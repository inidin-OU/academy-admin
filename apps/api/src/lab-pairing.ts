// A lab node's pairing from its code: the console connects (TLS 1.3, X25519MLKEM768 only), checks, hands over.
import { readFile } from "node:fs/promises";
import type { FastifyRequest } from "fastify";
import { request } from "node:http";
import { connect, type TLSSocket } from "node:tls";
import { AuthError } from "./auth.js";
import { ownPeerTls } from "./pq-tls.js";
import { warnIgnored } from "./ignored.js";

/**
 * A lab node's pairing (portal ADR 0492): the code its installer shows names its private address, the
 * port its pairing service waits on, the SHA-256 of its certificate and a one-time secret. The console
 * connects, checks the certificate against the code before it sends anything, and hands the node the
 * secret with a join token, the portal's door and the lab CA. The node then joins by itself.
 */
export interface PairingCode {
  address: string;
  port: number;
  fingerprint: string;
  secret: string;
  expiresAt: Date;
}

const PRIVATE_IPV4 = /^(10\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}|192\.168\.\d{1,3})\.\d{1,3}$/;

/** The code as the installer prints it: `lp1_` and base64url of `<address>:<port>:<sha256>:<secret>:<expiry>`. */
export function parsePairingCode(code: string, now = new Date()): PairingCode {
  const bad = () =>
    new AuthError(400, "lab_pair_code", "that is no pairing code (lp1_…, shown by the node's installer)");
  const m = /^lp1_([A-Za-z0-9_-]{40,400})$/.exec(code.replace(/\s+/g, ""));
  if (!m) throw bad();
  const parts = Buffer.from(m[1] ?? "", "base64url")
    .toString("utf8")
    .split(":");
  if (parts.length !== 5) throw bad();
  const [address, port, fingerprint, secret, expires] = parts as [string, string, string, string, string];
  if (
    !PRIVATE_IPV4.test(address) ||
    !/^\d{1,5}$/.test(port) ||
    Number(port) < 1 ||
    Number(port) > 65535 ||
    !/^[0-9a-f]{64}$/.test(fingerprint) ||
    !/^[0-9a-f]{32}$/.test(secret) ||
    !/^\d{9,11}$/.test(expires)
  )
    throw bad();
  const expiresAt = new Date(Number(expires) * 1000);
  if (expiresAt <= now)
    throw new AuthError(
      400,
      "lab_pair_expired",
      "the pairing code has expired: run the installer on the node again for a new one",
    );
  return { address, port: Number(port), fingerprint, secret, expiresAt };
}

/** The certificate's SHA-256 as the code writes it: lowercase hex without colons. */
const fingerprintOf = (socket: TLSSocket) =>
  (socket.getPeerCertificate()?.fingerprint256 ?? "").replace(/:/g, "").toLowerCase();

/** Connects with TLS and checks the certificate against the code; nothing goes out before that. */
function pinnedSocket(code: PairingCode, timeoutMs: number): Promise<TLSSocket> {
  return new Promise((resolve, reject) => {
    // The node's certificate is its own (no CA): the pin in the code is what is checked. Our own peer:
    // TLS 1.3 with the post-quantum hybrid only (ADR 0030).
    const socket = connect(
      ownPeerTls({ host: code.address, port: code.port, rejectUnauthorized: false, timeout: timeoutMs }),
    );
    const fail = (err: AuthError) => {
      socket.destroy();
      reject(err);
    };
    socket.once("secureConnect", () => {
      if (fingerprintOf(socket) !== code.fingerprint)
        return fail(
          new AuthError(
            502,
            "lab_pair_certificate",
            `the server at ${code.address}:${code.port} isn't the node that showed this code (its certificate differs)`,
          ),
        );
      socket.setTimeout(0);
      resolve(socket);
    });
    socket.once("timeout", () =>
      fail(new AuthError(502, "lab_pair_unreachable", `the node at ${code.address}:${code.port} doesn't answer`)),
    );
    socket.once("error", (err) =>
      fail(
        new AuthError(
          502,
          "lab_pair_unreachable",
          `the node at ${code.address}:${code.port} can't be reached (${err.message}): is its installer still waiting, and is port ${code.port} open to this server?`,
        ),
      ),
    );
  });
}

/** Hands the node what joining needs. Resolves when the node took it (202), else throws with its answer. */
export async function pairNode(
  code: PairingCode,
  values: { token: string; doorUrl: string; ca: string },
  timeoutMs = 10_000,
): Promise<void> {
  const socket = await pinnedSocket(code, timeoutMs);
  const body = JSON.stringify({ secret: code.secret, ...values });
  const answer = await new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = request(
      {
        createConnection: () => socket,
        method: "POST",
        path: "/v1/pair",
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
        timeout: timeoutMs,
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (d: string) => (text = (text + d).slice(0, 4000)));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
      },
    );
    req.on("timeout", () => req.destroy(new Error("no answer")));
    req.on("error", reject);
    req.end(body);
  }).catch((err: Error) => {
    throw new AuthError(502, "lab_pair_unreachable", `the node didn't answer the pairing (${err.message})`);
  });
  if (answer.status === 202) return;
  let message = answer.text;
  try {
    message = (JSON.parse(answer.text) as { message?: string }).message ?? message;
  } catch {
    // its text as it is
  }
  throw new AuthError(
    answer.status === 403 || answer.status === 410 ? 400 : 502,
    "lab_pair_refused",
    `the node refused: ${message}`,
  );
}

/**
 * A join's pairing: the code checked, the way (the private network only) and the door's lab CA, before
 * anything is made; null without a code in a self-hoster's tunnel (a join with a token). A node in the
 * private network joins only by its pairing (K6): the node installer refuses a token there.
 */
export async function pairingFor(
  code: string | undefined,
  way: "internal" | "wireguard",
  caFile: string,
): Promise<{ code: PairingCode; ca: string } | null> {
  if (!code) {
    if (way === "internal")
      throw new AuthError(
        400,
        "lab_pair_required",
        "a node in the private network joins by its pairing code (lp1_…, shown by its installer), not with a token",
      );
    return null;
  }
  const parsed = parsePairingCode(code);
  if (way !== "internal")
    throw new AuthError(
      409,
      "lab_pair_internal_only",
      "pairing works in the private network only; a tunnel joins with its token",
    );
  const ca = caFile
    ? await readFile(caFile, "utf8").catch(
        warnIgnored("lab.pairing-ca", "a CA file that can't be read refuses pairing", ""),
      )
    : "";
  if (!ca.includes("-----BEGIN CERTIFICATE-----"))
    throw new AuthError(
      409,
      "lab_door_ca_missing",
      "the console doesn't have the door's lab CA (PORTAL_LAB_DOOR_CA_FILE, copied from the portal's settings by the console's update)",
    );
  return { code: parsed, ca };
}

/** Hands the node the join; on a refusal or no answer `undo` runs (the join goes) and the error stands. */
export async function handOver(
  pairing: { code: PairingCode; ca: string },
  values: { token: string; doorUrl: string },
  undo: () => Promise<void>,
): Promise<void> {
  try {
    await pairNode(pairing.code, { ...values, ca: pairing.ca });
  } catch (err) {
    await undo();
    throw err;
  }
}

/** Who pairs: the guard let only a signed-in team member through. */
export function staffOf(req: FastifyRequest): string {
  if (!req.staff) throw new AuthError(401, "unauthenticated", "sign in first");
  return req.staff.id;
}
