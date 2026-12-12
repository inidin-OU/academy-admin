/**
 * The connections to a server: the probe's GET /metrics with the client certificate and its pin, and Redis's TLS
 * handshake. Their own part because they talk to the network, not to the database. Both are our own
 * peers: TLS 1.3 with the post-quantum hybrid only (ADR 0030).
 */
import { request as httpsRequest } from "node:https";
import { connect as tlsConnect, type TLSSocket } from "node:tls";
import { ownPeerTls } from "../pq-tls.js";
import { peerId, type PeerId } from "./pins.js";

/** Why a probe could not be read, by kind: the page offers to accept a new certificate for "certificate". */
export class ProbeError extends Error {
  constructor(
    readonly kind: "unreachable" | "timeout" | "refused" | "certificate" | "answer",
    message: string,
  ) {
    super(message);
  }
}

/**
 * Why a probe connection failed, by Node's code (never the message, which changes with Node and OpenSSL).
 * A handshake the probe refused (an SSL/TLS code, or the socket closed before the handshake ended) is
 * most often the console's client certificate that it doesn't know.
 */
function probeFailure(err: NodeJS.ErrnoException, shook: boolean): ProbeError {
  const code = err.code ?? "";
  if (code === "ECONNREFUSED") return new ProbeError("refused", "nothing listens on the probe's port (not installed?)");
  if (["EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT"].includes(err.code ?? ""))
    return new ProbeError("unreachable", "the server can't be reached");
  if (/^ERR_(SSL|TLS)_/.test(code) || (err.code === "ECONNRESET" && !shook))
    return new ProbeError(
      "certificate",
      "the TLS handshake failed (does the probe know the console's client certificate?)",
    );
  return new ProbeError("unreachable", code || "the connection failed");
}

/**
 * One GET /metrics with the client certificate, the probe's certificate checked against its pin (`pinned`: whether
 * what it showed counts; null at first contact). The answer names the certificate and its key (pins.ts).
 */
export function fetchProbe(
  address: string,
  port: number,
  tls: { cert: string; key: string },
  pinned: ((peer: PeerId) => boolean) | null,
  timeoutMs = 5000,
): Promise<{ text: string } & PeerId> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      ownPeerTls({
        host: address,
        port,
        path: "/metrics",
        method: "GET",
        cert: tls.cert,
        key: tls.key,
        // Self-signed: trusted by its pin, not by a CA (checked below before anything is read).
        rejectUnauthorized: false,
        agent: false,
        timeout: timeoutMs,
        headers: { accept: "text/plain" },
      }),
      (res) => {
        const x509 = (res.socket as TLSSocket).getPeerX509Certificate?.();
        if (!x509) {
          res.destroy();
          return reject(new ProbeError("certificate", "the probe showed no certificate"));
        }
        const peer = peerId(x509);
        if (pinned && !pinned(peer)) {
          res.destroy();
          return reject(new ProbeError("certificate", "the probe showed another certificate than the one pinned"));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new ProbeError("answer", `the probe answered ${res.statusCode}`));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > 4 * 1024 * 1024) {
            res.destroy();
            reject(new ProbeError("answer", "the probe's answer is too large"));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () => resolve({ text: Buffer.concat(chunks).toString("utf8"), ...peer }));
        res.on("error", (err) => reject(new ProbeError("answer", err.message)));
      },
    );
    req.on("timeout", () =>
      req.destroy(new ProbeError("timeout", `the probe didn't answer within ${Math.round(timeoutMs / 1000)} s`)),
    );
    let shook = false;
    req.on("socket", (s) => s.once("secureConnect", () => (shook = true)));
    req.on("error", (err: NodeJS.ErrnoException) => reject(err instanceof ProbeError ? err : probeFailure(err, shook)));
    req.end();
  });
}

/**
 * Redis on the database server, without its password: a TLS handshake on its TLS port, with the
 * certificate checked against the database server's CA (DATABASE_SSL_CA_FILE) and its address.
 * Without the CA it only says whether something answers with TLS.
 */
export function redisAnswers(
  address: string,
  port: number,
  ca: string | null,
  timeoutMs = 5000,
): Promise<{ reachable: boolean; tls: boolean; error: string | null }> {
  return new Promise((resolve) => {
    const socket = tlsConnect(
      ownPeerTls({
        host: address,
        port,
        ...(ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: false }),
        timeout: timeoutMs,
      }),
    );
    const done = (r: { reachable: boolean; tls: boolean; error: string | null }) => {
      socket.destroy();
      resolve(r);
    };
    socket.once("secureConnect", () => done({ reachable: true, tls: true, error: null }));
    socket.once("timeout", () => done({ reachable: false, tls: false, error: "no answer within 5 s" }));
    socket.once("error", (err: NodeJS.ErrnoException) =>
      done({
        reachable: false,
        tls: false,
        error: err.code === "ECONNREFUSED" ? "nothing listens on its TLS port" : (err.code ?? err.message),
      }),
    );
  });
}
