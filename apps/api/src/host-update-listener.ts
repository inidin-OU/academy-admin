/**
 * Where the servers' update helpers fetch their orders (ADR 0029; step U3 of the plan "Server-Updates aus der Konsole"):
 * a TLS 1.3 port of its own on the console's private address (HOST_UPDATE_LISTEN), with the console's probe client
 * certificate as its own (the one every probe already trusts, so the helper can pin it). A server is let in only with
 * the very certificate the console pinned for its probe at the address it comes from (admin.server_probe_pins). The
 * console never connects to a server for this, and no server listens for it (E2 of the plan).
 *
 *   GET  /host-update/order               the server's next order as text (204: none)
 *   POST /host-update/orders/<id>/result  the helper's answer to the order it fetched
 */
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { TLSSocket } from "node:tls";
import type { Db } from "./db.js";
import { nextOrder, orderText, parseResult, recordResult } from "./host-update-orders.js";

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

/** Whether the client showed the certificate pinned for its probe at the address it comes from. */
export async function pinned(db: Db, address: string, certSha256: string): Promise<boolean> {
  if (!certSha256) return false;
  const [pin] = await db.admin<{ certSha256: string }[]>`
    select cert_sha256 from admin.server_probe_pins where address = ${address}`;
  return pin?.certSha256 === certSha256;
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

/** One request of a helper: who it is first, then the two routes; anything else is 404. */
export async function handle(db: Db, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const send = (status: number, body = "") => {
    res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
    res.end(body);
  };
  const address = peerAddress(req);
  const cert = (req.socket as TLSSocket).getPeerCertificate?.()?.fingerprint256 ?? "";
  if (!(await pinned(db, address, cert))) return send(403, "not a server whose probe the console pinned\n");
  const url = new URL(req.url ?? "/", "https://console");
  if (req.method === "GET" && url.pathname === "/host-update/order") {
    const order = await nextOrder(db, address);
    return order ? send(200, orderText(order)) : send(204);
  }
  const m = /^\/host-update\/orders\/([0-9a-f-]{36})\/result$/.exec(url.pathname);
  if (req.method === "POST" && m) {
    const body = await readBody(req);
    if (body === null) return send(413, "too large\n");
    const result = parseResult(body);
    if (!result || result.id !== m[1]) return send(400, "not a result\n");
    return (await recordResult(db, address, result)) ? send(204) : send(409, "no such order open for this server\n");
  }
  send(404);
}

/** Starts the port; the console's probe certificate and key are its own. */
export function startHostUpdateListener(
  db: Db,
  opts: { listen: string; certFile: string; keyFile: string },
  log: { warn: (o: object, m: string) => void },
): Server {
  const { host, port } = parseListen(opts.listen);
  const server = createServer(
    {
      cert: readFileSync(opts.certFile, "utf8"),
      key: readFileSync(opts.keyFile, "utf8"),
      minVersion: "TLSv1.3",
      // The servers' probe certificates are self-signed: asked for, then checked against their pins (handle).
      requestCert: true,
      rejectUnauthorized: false,
      requestTimeout: 30_000,
    },
    (req, res) =>
      void handle(db, req, res).catch((err: unknown) => {
        log.warn({ err }, "host update: a helper's request failed");
        if (!res.headersSent) res.writeHead(500).end();
      }),
  );
  server.on("tlsClientError", () => undefined);
  server.listen(port, host);
  return server;
}
