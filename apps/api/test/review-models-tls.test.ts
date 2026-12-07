// Exercises “why a connection failed” with temporary directories.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthError } from "../src/auth.js";
import { probe, reason, reviewIo, type Lookup } from "../src/review-models.js";

/*
 * How the console reaches a review model (the portal's ADR 0486) when its name has more than one
 * address: the check of 01.12.2026 answered 422 "unreachable" for a server that answers on IPv4 only
 * while its name resolved to IPv6 first. Both connections now try every address, and the address
 * kept is the one the certificate was seen on. No database: probe() with the real connections and a
 * name resolved by the test.
 */
const dir = mkdtempSync(join(tmpdir(), "console-review-tls-"));
const openssl = (...args: string[]) => spawnSync("openssl", args, { cwd: dir, encoding: "utf8" });
const hasOpenssl = openssl("version").status === 0;
let server: Server | null = null;
let port = 0;
let ca = "";

/** An Ollama stand-in on 127.0.0.1 only, its certificate for llm.test from an internal authority. */
function ollama() {
  const ec = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes"];
  const ok = (r: { status: number | null }) => expect(r.status).toBe(0);
  ok(
    openssl(
      "req",
      "-x509",
      ...ec,
      "-days",
      "1",
      "-subj",
      "/CN=net-ca",
      "-addext",
      "basicConstraints=critical,CA:TRUE",
      "-keyout",
      "ca.key",
      "-out",
      "ca.crt",
    ),
  );
  ok(openssl("req", "-new", ...ec, "-subj", "/CN=llm.test", "-keyout", "srv.key", "-out", "srv.csr"));
  writeFileSync(join(dir, "srv.ext"), "subjectAltName=DNS:llm.test\nextendedKeyUsage=serverAuth\n");
  ok(
    openssl(
      "x509",
      "-req",
      "-in",
      "srv.csr",
      "-CA",
      "ca.crt",
      "-CAkey",
      "ca.key",
      "-set_serial",
      "1",
      "-days",
      "1",
      "-extfile",
      "srv.ext",
      "-out",
      "srv.crt",
    ),
  );
  ca = readFileSync(join(dir, "ca.crt"), "utf8").trim();
  return createServer(
    { key: readFileSync(join(dir, "srv.key")), cert: readFileSync(join(dir, "srv.crt")) },
    (req, res) => {
      const json = (body: unknown) =>
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (req.url === "/v1/models") return json({ object: "list", data: [{ id: "qwen3.5:2b", owned_by: "library" }] });
      if (req.url === "/api/version") return json({ version: "0.12.0" });
      res.writeHead(404).end();
    },
  );
}

/** A name that resolves to these addresses, in this order (IPv6 first, as many resolvers give it). */
const resolvesTo =
  (...addresses: string[]): Lookup =>
  (_name, options, callback) => {
    const all = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
    const first = all[0] ?? { address: "127.0.0.1", family: 4 };
    if ((options as { all?: boolean }).all) (callback as (e: null, a: typeof all) => void)(null, all);
    else (callback as (e: null, a: string, f: number) => void)(null, first.address, first.family);
  };

beforeAll(async () => {
  if (!hasOpenssl) return;
  server = ollama();
  const s = server;
  await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
  port = (s.address() as AddressInfo).port;
});
afterAll(() => {
  server?.close();
});

describe.skipIf(!hasOpenssl)("a review model whose name has an IPv6 and an IPv4 address", () => {
  it("is reached on IPv4 when the server listens there only, and that address is kept", async () => {
    const io = reviewIo(resolvesTo("::1", "127.0.0.1"));
    const seen = await probe({ url: `https://llm.test:${port}/v1`, apiKey: null, model: "qwen3.5:2b", ca }, io);
    expect(seen.server).toBe("ollama");
    expect(seen.address).toBe("127.0.0.1");
    expect(seen.certSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("still checks the certificate against the name", async () => {
    const io = reviewIo(resolvesTo("::1", "127.0.0.1"));
    const err = await probe({ url: `https://other.test:${port}`, apiKey: null, model: "qwen3.5:2b", ca }, io).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AuthError);
    expect((err as AuthError).code).toBe("unreachable");
  });

  it("says why when none of its addresses answers", async () => {
    // Port 1 on loopback: nothing listens there, on either address.
    const io = reviewIo(resolvesTo("::1", "127.0.0.1"));
    const err = await probe({ url: "https://llm.test:1", apiKey: null, model: "qwen3.5:2b", ca }, io).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AuthError);
    expect((err as AuthError).code).toBe("unreachable");
    // Not "could not be reached: " with nothing after it.
    expect((err as AuthError).message).toMatch(/reached: \S/);
  });
});

describe("why a connection failed", () => {
  it("is the error's message, else its attempts', else its code", () => {
    expect(reason(new Error("timeout"))).toBe("timeout");
    expect(reason(new AggregateError([new Error("a"), new Error("b")], ""))).toBe("a; b");
    expect(reason(Object.assign(new AggregateError([], ""), { code: "ECONNREFUSED" }))).toBe("ECONNREFUSED");
    expect(reason("plain")).toBe("plain");
  });
});
