// Exercises the post-quantum TLS helper with real handshakes on loopback (ADR 0030): the hybrid X25519MLKEM768 for
// every kind of options, our own peers and TLS 1.2 refused, a third party's fallback warned once per host.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, createServer, type TLSSocket } from "node:tls";
import { afterAll, describe, expect, it } from "vitest";
import {
  applyPqTlsDefaults,
  checkGroup,
  HYBRID_GROUP,
  negotiatedGroup,
  ownPeerTls,
  POSTGRES_GROUPS,
  postgresTls,
  THIRD_PARTY_GROUPS,
  thirdPartyTls,
  serverTls,
} from "../src/pq-tls.js";

const dir = mkdtempSync(join(tmpdir(), "console-pq-tls-"));
const openssl = (...args: string[]) => spawnSync("openssl", args, { cwd: dir, encoding: "utf8" });
// A self-signed certificate for the servers below (as db-tls.test.ts makes its own); no openssl: skipped.
const ec = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "1"];
const made = openssl("req", "-x509", ...ec, "-subj", "/CN=localhost", "-keyout", "k.pem", "-out", "c.pem");
const hasOpenssl = made.status === 0;

const servers: ReturnType<typeof createServer>[] = [];
afterAll(() => servers.forEach((s) => s.close()));

/** A TLS server on loopback offering the given groups (a test may offer a classic curve on purpose). */
async function server(groups: string, minVersion: "TLSv1.2" | "TLSv1.3" = "TLSv1.3") {
  const s = createServer({
    key: readFileSync(join(dir, "k.pem")),
    cert: readFileSync(join(dir, "c.pem")),
    ecdhCurve: groups,
    minVersion,
    maxVersion: minVersion,
  });
  s.on("secureConnection", (sock) => sock.end());
  s.on("tlsClientError", () => undefined);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return (s.address() as AddressInfo).port;
}

/** The group a client with these options agrees on, or the error's code. */
function handshake(port: number, options: object): Promise<string> {
  return new Promise((resolve) => {
    const socket: TLSSocket = connect({ host: "127.0.0.1", port, rejectUnauthorized: false, ...options }, () => {
      resolve(negotiatedGroup(socket) ?? "none");
      socket.destroy();
    });
    socket.on("error", (err: NodeJS.ErrnoException) => resolve(err.code ?? "error"));
  });
}

describe("the post-quantum TLS options", () => {
  it("are TLS 1.3 with the hybrid; our own peers get nothing else", () => {
    expect(ownPeerTls({ ca: "x" })).toEqual({ ca: "x", minVersion: "TLSv1.3", ecdhCurve: "X25519MLKEM768" });
    expect(thirdPartyTls().ecdhCurve).toBe(THIRD_PARTY_GROUPS);
    expect(serverTls().ecdhCurve).toBe(THIRD_PARTY_GROUPS);
    expect(postgresTls().ecdhCurve).toBe(POSTGRES_GROUPS);
  });
});

describe.skipIf(!hasOpenssl)("a handshake", () => {
  it("agrees on X25519MLKEM768 with each kind of options", async () => {
    const port = await server(`${HYBRID_GROUP}:X25519:prime256v1`);
    for (const options of [ownPeerTls(), thirdPartyTls(), postgresTls(), serverTls()])
      expect(await handshake(port, options)).toBe(HYBRID_GROUP);
  });

  it("refuses a peer of our own without the hybrid, and a server with TLS 1.2 only", async () => {
    expect(await handshake(await server("X25519"), ownPeerTls())).toMatch(/^ERR_SSL/);
    expect(await handshake(await server(HYBRID_GROUP, "TLSv1.2"), thirdPartyTls())).toMatch(/^ERR_SSL/);
  });

  it("lets a third party fall back to X25519 and logs the host once", async () => {
    const port = await server("X25519");
    const warned: string[] = [];
    applyPqTlsDefaults((host, group) => warned.push(`${host} ${group}`));
    expect(await handshake(port, { ...thirdPartyTls(), servername: "mail.example.test" })).toBe("X25519");
    expect(await handshake(port, { ...thirdPartyTls(), servername: "mail.example.test" })).toBe("X25519");
    // PostgreSQL 18 (portal ADR 0615): the classic P-256 that PostgreSQL 17 needed is no longer offered.
    expect(await handshake(await server("prime256v1"), postgresTls())).not.toBe("prime256v1");
    expect(postgresTls().ecdhCurve).toBe("X25519MLKEM768:X25519");
    expect(warned[0]).toBe("mail.example.test X25519");
    expect(warned.filter((w) => w.startsWith("mail.example.test"))).toHaveLength(1);
    // A socket without a handshake behind it says nothing.
    checkGroup({ getEphemeralKeyInfo: () => null } as unknown as TLSSocket, "x");
    expect(warned.some((w) => w.startsWith("x "))).toBe(false);
  });
});

// Microsoft (sign-in, Graph, SharePoint, Azure AI, Teams), OVHcloud's KMS (C2PA signing) and Europe PMC offer only
// the NIST curves: without them the handshake fails or the connection is reset (outage of 11.12.2026).
describe("the third parties' groups", () => {
  it("keep P-256 and P-384 after the hybrid, for hosts that offer only the NIST curves", () => {
    const groups = THIRD_PARTY_GROUPS.split(":");
    expect(groups[0]).toBe("X25519MLKEM768");
    expect(groups).toEqual(expect.arrayContaining(["P-256", "P-384"]));
  });
});
