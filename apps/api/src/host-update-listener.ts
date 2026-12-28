/**
 * Where the servers' update helpers fetch their orders (ADR 0029; step U3 of the plan "Server-Updates aus der Konsole"):
 * a TLS 1.3 port of its own on the console's private address (HOST_UPDATE_LISTEN), with the console's probe client
 * certificate as its own (the one every probe already trusts, so the helper can pin it). A server is let in only with
 * the very certificate the console pinned for its probe at the address it comes from (admin.server_probe_pins). The
 * console never connects to a server for this, and no server listens for it (E2 of the plan).
 *
 *   GET  /host-update/order               the server's next order as text (204: none)
 *   POST /host-update/orders/<id>/result  the helper's answer to the order it fetched
 *   GET  /host-update/client-ca           the console's probe client certificates: the current one and, while it
 *                                         rotates, the next one (ADR 0031); the probe trusts them, the helper pins them
 *   POST /host-update/next-cert           the probe's next certificate when it takes a new key (ADR 0031)
 *   POST /host-update/events              the server's shipper: its journal's warnings and errors, lines of the
 *                                         common format (ADR 0049, ADR 0052; ops-events-shipped.ts), with its
 *                                         counts in x-academy-dropped and x-academy-queued
 *
 * The pins are by key (server-probes/pins.ts): a probe that renewed its certificate with the same key still counts.
 * The console's own certificate rotates too: the port reads it again when its files changed (every ten minutes).
 */
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import type { TLSSocket } from "node:tls";
import type { Db } from "./db.js";
import { checkGroup, serverTls } from "./pq-tls.js";
import { nextOrder, orderText, parseResult, recordResult } from "./host-update-orders.js";
import { announceNextKey, peerId, pinMatches, probePin } from "./server-probes/pins.js";
import { recordShipped, shipperState } from "./ops-events-shipped.js";

/** The largest answer a helper may send (its output is cut at 48 KiB). */
const MAX_BODY = 256 * 1024;
const PRIVATE =
  /^(10\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}|192\.168\.[0-9]{1,3}\.[0-9]{1,3}|172\.(1[6-9]|2[0-9]|3[01])\.[0-9]{1,3}\.[0-9]{1,3}|127\.0\.0\.1):([0-9]{2,5})$/;

/** HOST_UPDATE_LISTEN, "<private address>:<port>": never a public address or all of them. */
export function parseListen(listen: string): { host: string; port: number } {
  const m = PRIVATE.exec(listen);
  if (!m) throw new Error(`HOST_UPDATE_LISTEN must be <private address>:<port>, not ${listen}`);
  return { host: listen.slice(0, listen.lastIndexOf(":")), port: Number(m[m.length - 1]) };
}

/** The address a connection comes from, without IPv6's prefix for IPv4. */
const peerAddress = (req: IncomingMessage) => (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");

/** Whether the client showed the key pinned for its probe (or the next one announced) at the address it comes from. */
export async function pinned(db: Db, address: string, socket: TLSSocket): Promise<boolean> {
  const cert = socket.getPeerX509Certificate?.();
  if (!cert) return false;
  const pin = await probePin(db, address);
  return !!pin && pinMatches(pin, peerId(cert));
}

/** The console's probe client certificates a helper fetches: the bundle the rotation writes, else the certificate. */
export function clientCa(opts: { certFile: string; bundleFile?: string }): string {
  try {
    if (opts.bundleFile) return readFileSync(opts.bundleFile, "utf8");
  } catch {
    // No rotation yet: the certificate alone.
  }
  return readFileSync(opts.certFile, "utf8");
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        req.destroy();
        resolve(null);
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** The routes that take a body (its size already checked): the answer's status and text. */
async function posted(
  db: Db,
  address: string,
  path: string,
  body: string,
  headers: IncomingHttpHeaders = {},
): Promise<[number, string]> {
  if (path === "/host-update/next-cert") {
    const refused = await announceNextKey(db, address, body);
    return refused ? [400, `${refused}\n`] : [204, ""];
  }
  if (path === "/host-update/events") {
    const shipped = await recordShipped(db, address, body, shipperState(headers));
    if (!shipped) return [413, "too many lines: at most 500 at once\n"];
    return [200, `kinds ${shipped.kinds} kept ${shipped.kept} skipped ${shipped.skipped}\n`];
  }
  const m = /^\/host-update\/orders\/([0-9a-f-]{36})\/result$/.exec(path);
  if (!m) return [404, ""];
  const result = parseResult(body);
  if (!result || result.id !== m[1]) return [400, "not a result\n"];
  return (await recordResult(db, address, result)) ? [204, ""] : [409, "no such order open for this server\n"];
}

/** One request of a helper: who it is first, then the routes; anything else is 404. */
export async function handle(
  db: Db,
  req: IncomingMessage,
  res: ServerResponse,
  certs: { certFile: string; bundleFile?: string } = { certFile: "" },
): Promise<void> {
  const send = (status: number, body = "") => {
    res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
    res.end(body);
  };
  const address = peerAddress(req);
  if (!(await pinned(db, address, req.socket as TLSSocket)))
    return send(403, "not a server whose probe the console pinned\n");
  const url = new URL(req.url ?? "/", "https://console");
  if (req.method === "GET" && url.pathname === "/host-update/client-ca") {
    const pem = clientCa(certs);
    const sha = createHash("sha256").update(pem).digest("hex");
    await db.admin`update admin.server_probe_pins set client_ca_sha256 = ${sha}, client_ca_at = now() where address = ${address}`;
    return send(200, pem);
  }
  if (req.method === "GET" && url.pathname === "/host-update/order") {
    const order = await nextOrder(db, address);
    return order ? send(200, orderText(order)) : send(204);
  }
  if (req.method === "POST") {
    const body = await readBody(req);
    if (body === null) return send(413, "too large\n");
    const [status, text] = await posted(db, address, url.pathname, body, req.headers);
    return send(status, text);
  }
  send(404);
}

/**
 * Starts the port; the console's probe certificate and key are its own. TLS 1.3, the post-quantum
 * hybrid first (ADR 0030); a helper whose OpenSSL falls back to X25519 is logged.
 */
export function startHostUpdateListener(
  db: Db,
  opts: { listen: string; certFile: string; keyFile: string; bundleFile?: string },
  log: { warn: (o: object, m: string) => void },
): Server {
  const { host, port } = parseListen(opts.listen);
  const own = () => ({ cert: readFileSync(opts.certFile, "utf8"), key: readFileSync(opts.keyFile, "utf8") });
  const server = createServer(
    serverTls({
      ...own(),
      // The servers' probe certificates are self-signed: asked for, then checked against their pins (handle).
      requestCert: true,
      rejectUnauthorized: false,
      requestTimeout: 30_000,
    }),
    (req, res) =>
      void handle(db, req, res, opts).catch((err: unknown) => {
        log.warn({ err }, "host update: a helper's request failed");
        if (!res.headersSent) res.writeHead(500).end();
      }),
  );
  server.on("tlsClientError", () => undefined);
  server.on("secureConnection", (socket: TLSSocket) => checkGroup(socket, socket.remoteAddress ?? "?"));
  server.listen(port, host);
  // The console's certificate rotates (deploy/update/probe-client-cert.sh, ADR 0031): taken anew once its file changed.
  let seen = statSync(opts.certFile).mtimeMs;
  const reload = setInterval(() => {
    try {
      const now = statSync(opts.certFile).mtimeMs;
      if (now === seen) return;
      server.setSecureContext(serverTls({ ...own() }));
      seen = now;
    } catch (err) {
      log.warn({ err }, "host update: the console's new probe certificate could not be read; the old one stays");
    }
  }, 600_000);
  reload.unref();
  server.on("close", () => clearInterval(reload));
  return server;
}
