// Exercises the address of a review model run by the platform with in-process HTTP requests and temporary directories.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { openSecret } from "../src/org-audit.js";
import { checkUrl, rootOf } from "../src/review-models.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

/** Organisations → AI → Review model (the portal's ADR 0486): a review model the platform runs for an organisation. */
const config = {
  ...loadConfig(),
  logLevel: "silent" as const,
  consoleKey: Buffer.alloc(32, 9),
  mail: { siteName: "Academy" },
};
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;

// A vLLM stand-in at 127.0.0.1 whose certificate an internal authority issued, as on the platform's network.
const dir = mkdtempSync(join(tmpdir(), "console-review-ca-"));
const openssl = (...args: string[]) => spawnSync("openssl", args, { cwd: dir, encoding: "utf8" });
const hasOpenssl = openssl("version").status === 0;
let server: Server | null = null;
let url = "";
let ca = "";
const keys: (string | undefined)[] = [];

function vllm() {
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
      "/CN=lab-ca",
      "-addext",
      "basicConstraints=critical,CA:TRUE",
      "-keyout",
      "ca.key",
      "-out",
      "ca.crt",
    ),
  );
  ok(openssl("req", "-new", ...ec, "-subj", "/CN=127.0.0.1", "-keyout", "srv.key", "-out", "srv.csr"));
  writeFileSync(join(dir, "srv.ext"), "subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n");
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
      keys.push(req.headers.authorization);
      if (req.url === "/v1/models")
        return res
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ data: [{ id: "qwen3.5-2b", owned_by: "vllm" }] }));
      res.writeHead(404).end();
    },
  );
}

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  // The core schema comes without the portal's seed rows: an organisation needs its kind.
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
  if (hasOpenssl) {
    server = vllm();
    const s = server;
    await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
    url = `https://127.0.0.1:${(s.address() as AddressInfo).port}/v1`;
  }
});
afterAll(async () => {
  server?.close();
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `r${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Operator ${n}`, roles);
  const origin = config.origin;
  const post = (u: string, payload: object) => app.inject({ method: "POST", url: u, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0] ?? "";
  return {
    email,
    get: (u: string) => app.inject({ method: "GET", url: u, headers: { cookie } }),
    post: (u: string, payload: object) => app.inject({ method: "POST", url: u, payload, headers: { cookie, origin } }),
    put: (u: string, payload: object) => app.inject({ method: "PUT", url: u, payload, headers: { cookie, origin } }),
    del: (u: string) => app.inject({ method: "DELETE", url: u, headers: { cookie, origin } }),
  };
}

async function organisation() {
  const slug = `org-${++n}-${Date.now()}`;
  const [t] = await sql<
    { id: string }[]
  >`insert into tenants (slug, name) values (${slug}, ${`Org ${n}`}) returning id`;
  if (!t) throw new Error("no organisation");
  return t.id;
}

describe("the address of a review model run by the platform", () => {
  it("is https without credentials, private addresses allowed; kept without /v1", () => {
    expect(() => checkUrl("http://10.20.30.21")).toThrow(/https/);
    expect(() => checkUrl("https://u:p@10.20.30.21")).toThrow(/address only/);
    expect(checkUrl("https://10.20.30.21:8443/v1").hostname).toBe("10.20.30.21");
    expect(rootOf("https://10.20.30.21:8443/v1/")).toBe("https://10.20.30.21:8443");
  });
});

describe.skipIf(!hasOpenssl)("a review model the platform runs for an organisation (the portal's ADR 0486)", () => {
  it("is set by the AI team after a check, its key sealed with the console's key, and logged", async () => {
    const ai = await member(["ai"]);
    const tenantId = await organisation();
    const at = `/api/organisations/${tenantId}/review-model`;
    expect((await ai.get(at)).json()).toEqual({ available: true, model: null });
    // Without the internal authority the certificate isn't trusted.
    const untrusted = await ai.put(at, { url, model: "qwen3.5-2b", apiKey: "review-key-123" });
    expect([untrusted.statusCode, untrusted.json().error]).toEqual([422, "unreachable"]);
    expect((await ai.put(at, { url, model: "other", apiKey: "review-key-123", caCert: ca })).json().error).toBe(
      "model_missing",
    );
    const set = await ai.put(at, { url, model: "qwen3.5-2b", apiKey: "review-key-123", caCert: ca });
    expect(set.statusCode).toBe(200);
    expect(set.json().model).toMatchObject({
      url: url.replace(/\/v1$/, ""),
      model: "qwen3.5-2b",
      server: "vllm",
      address: "127.0.0.1",
      hasKey: true,
      hasCa: true,
      state: "ok",
      enabled: true,
      setBy: ai.email,
    });
    expect(set.body).not.toContain("review-key-123");
    expect(keys.at(-1)).toBe("Bearer review-key-123");
    const [row] = await sql<{ apiKey: string; baseUrl: string }[]>`
      select api_key, base_url from knowledge_review_managed where tenant_id = ${tenantId}`;
    expect(openSecret(config.consoleKey, Buffer.from(row?.apiKey ?? "", "base64"))).toBe("review-key-123");
    const [logged] = await sql<{ action: string; details: Record<string, unknown> }[]>`
      select action, details from audit_log where tenant_id = ${tenantId} order by seq desc limit 1`;
    expect(logged).toMatchObject({
      action: "operator.knowledge_review_managed_set",
      details: { model: "qwen3.5-2b", server: "vllm" },
    });
    expect(JSON.stringify(logged)).not.toContain("127.0.0.1");

    // Set again without a key or authority: both stay, so does the organisation's switch.
    await sql`update knowledge_review_managed set org_enabled = false where tenant_id = ${tenantId}`;
    const again = await ai.put(at, { url, model: "qwen3.5-2b" });
    expect(again.json().model).toMatchObject({ hasKey: true, hasCa: true, enabled: false });
    expect(keys.at(-1)).toBe("Bearer review-key-123");

    // Checked again on request; a server that is gone marks it failed with the reason, for the team only.
    expect((await ai.post(`${at}/check`, {})).json().model.state).toBe("ok");
    await sql`update knowledge_review_managed set base_url = 'https://127.0.0.1:1' where tenant_id = ${tenantId}`;
    const failed = (await ai.post(`${at}/check`, {})).json().model;
    expect(failed).toMatchObject({ state: "failed", error: expect.stringContaining("could not be reached") });

    // Others may read it at most; removing it is logged.
    const support = await member(["support"]);
    expect((await support.put(at, { url, model: "qwen3.5-2b" })).statusCode).toBe(403);
    expect((await ai.del(at)).statusCode).toBe(200);
    expect((await ai.get(at)).json().model).toBeNull();
    expect((await ai.del(at)).statusCode).toBe(404);
    const [gone] = await sql<{ action: string }[]>`
      select action from audit_log where tenant_id = ${tenantId} order by seq desc limit 1`;
    expect(gone?.action).toBe("operator.knowledge_review_managed_removed");
  });
});
