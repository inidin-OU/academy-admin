/**
 * A lab node's pairing from the console (portal ADR 0492): the code the node's installer shows, and the
 * handover to its pairing service, which only happens to the node whose certificate the code names.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pairNode, parsePairingCode, type PairingCode } from "../src/lab-pairing.js";

const encode = (s: string) => `lp1_${Buffer.from(s).toString("base64url")}`;
const fp = "ab".repeat(32);
const secret = "0123456789abcdef0123456789abcdef";
const later = Math.floor(Date.now() / 1000) + 3600;

describe("the pairing code", () => {
  it("names a private address, a port, a certificate's SHA-256, a secret and its time", () => {
    const code = parsePairingCode(`  ${encode(`10.20.30.31:7071:${fp}:${secret}:${later}`)}\n`);
    expect(code).toEqual({
      address: "10.20.30.31",
      port: 7071,
      fingerprint: fp,
      secret,
      expiresAt: new Date(later * 1000),
    });
  });

  it("refuses anything else, and a code past its time", () => {
    for (const bad of [
      "lj_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      encode(`8.8.8.8:7071:${fp}:${secret}:${later}`),
      encode(`10.20.30.31:70710:${fp}:${secret}:${later}`),
      encode(`10.20.30.31:7071:${fp.slice(2)}:${secret}:${later}`),
      encode(`10.20.30.31:7071:${fp}:short:${later}`),
      encode(`10.20.30.31:7071:${fp}:${secret}`),
    ])
      expect(() => parsePairingCode(bad), bad).toThrow(expect.objectContaining({ code: "lab_pair_code" }));
    expect(() => parsePairingCode(encode(`10.20.30.31:7071:${fp}:${secret}:${later - 7200}`))).toThrow(
      expect.objectContaining({ code: "lab_pair_expired" }),
    );
  });
});

const haveOpenssl = spawnSync("openssl", ["version"]).status === 0;

describe.skipIf(!haveOpenssl)("the handover to the node", () => {
  let server: Server;
  let port = 0;
  let fingerprint = "";
  const got: { path?: string; body: unknown }[] = [];
  let answer = { status: 202, message: "paired: the node joins now" };

  beforeAll(async () => {
    const dir = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), "lab-pairing-"));
    const cert = join(dir, "cert.pem");
    const key = join(dir, "key.pem");
    const made = spawnSync("openssl", [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:P-256",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-keyout",
      key,
      "-out",
      cert,
    ]);
    if (made.status !== 0) throw new Error(`openssl: ${made.stderr}`);
    const der = Buffer.from(readFileSync(cert, "utf8").replace(/-----[^-]+-----|\s/g, ""), "base64");
    fingerprint = createHash("sha256").update(der).digest("hex");
    server = createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (req, res) => {
      let body = "";
      req.setEncoding("utf8").on("data", (d: string) => (body += d));
      req.on("end", () => {
        got.push({ path: req.url, body: JSON.parse(body) });
        res
          .writeHead(answer.status, { "content-type": "application/json" })
          .end(JSON.stringify({ message: answer.message }));
      });
    });
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((done) => server.close(() => done())));

  const values = {
    token: `lj_${"b".repeat(43)}`,
    doorUrl: "https://10.20.30.10:4443",
    ca: "-----BEGIN CERTIFICATE-----\n",
  };
  const code = (over: Partial<PairingCode> = {}): PairingCode => ({
    address: "127.0.0.1",
    port,
    fingerprint,
    secret,
    expiresAt: new Date(later * 1000),
    ...over,
  });

  it("hands the secret with the join's values to the node the code names", async () => {
    await pairNode(code(), values);
    expect(got.at(-1)).toEqual({ path: "/v1/pair", body: { secret, ...values } });
  });

  it("sends nothing to a server with another certificate", async () => {
    const before = got.length;
    await expect(pairNode(code({ fingerprint: "cd".repeat(32) }), values)).rejects.toMatchObject({
      code: "lab_pair_certificate",
    });
    expect(got.length).toBe(before);
  });

  it("says what the node answered when it refuses, and when nobody answers", async () => {
    answer = { status: 403, message: "the pairing code doesn't match this node" };
    await expect(pairNode(code(), values)).rejects.toMatchObject({
      status: 400,
      code: "lab_pair_refused",
      message: "the node refused: the pairing code doesn't match this node",
    });
    answer = { status: 202, message: "paired: the node joins now" };
    await expect(pairNode(code({ port: 1 }), values, 2000)).rejects.toMatchObject({ code: "lab_pair_unreachable" });
  });
});
