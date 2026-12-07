/**
 * The provider register (the portal's platform_providers, its migration 0404, ADR 0359): added,
 * changed and removed by operations, read by the auditor, closed to the rest; checked as the table
 * checks; logged; the English purpose translated by DeepL (a stand-in here) without saving it; and
 * portal_outdated while the portal lacks the table.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig, type Config } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { sealSecret } from "../src/org-audit.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

let fake: Server;
let config: Config;
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;
const CONSOLE_KEY = Buffer.alloc(32, 7);
const DEEPL_KEY = "deepl-test-key:fx";
const deeplRequests: { text: string[]; source_lang: string; target_lang: string; formality?: string }[] = [];
let deeplDown = new Set<string>();

beforeAll(async () => {
  fake = createServer((req, res) => {
    let body = "";
    req
      .on("data", (c: Buffer) => (body += c))
      .on("end", () => {
        const q = JSON.parse(body) as { text: string[]; source_lang: string; target_lang: string; formality?: string };
        deeplRequests.push(q);
        if (req.headers.authorization !== `DeepL-Auth-Key ${DEEPL_KEY}`) return res.writeHead(403).end("{}");
        if (deeplDown.has(q.target_lang)) return res.writeHead(503).end("{}");
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ translations: q.text.map((t) => ({ text: `${q.target_lang}: ${t}` })) }));
      });
  });
  await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  const loaded = loadConfig();
  config = { ...loaded, logLevel: "silent" as const, consoleKey: CONSOLE_KEY, ai: { ...loaded.ai, deeplUrl: base } };
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await sql`delete from platform_providers`;
  await sql`delete from platform_deepl`;
  await app.close();
  await end();
  await new Promise((done) => fake.close(done));
});
beforeEach(async () => {
  await sql`delete from platform_providers`;
  deeplDown = new Set();
});

async function member(roles: Role[]) {
  const email = `pr${++n}-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const [staff] = await db.admin<{ id: string }[]>`select id from admin.staff where email = ${email}`;
  return {
    id: staff!.id,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
    del: (url: string) => app.inject({ method: "DELETE", url, headers: { cookie, origin } }),
  };
}

const audit = (staffId: string) => db.admin<{ action: string; detail: Record<string, unknown> }[]>`
  select action, detail from admin.audit where staff_id = ${staffId} and action like 'provider_%' order by at, id`;

const HOST = {
  name: "Example Cloud",
  legalName: "Example Cloud SAS",
  address: "1 Rue de l'Exemple, 59100 Roubaix, France",
  country: "fr",
  area: "hosting",
  purpose: { en: "Runs the servers  and keeps\nthe backups.", de: "Betreibt die Server.", fr: "" },
  transfer: "eea",
  privacyUrl: "https://example.test/privacy",
  dpaSince: "2026-01-15",
  note: "Contract in the folder.\nRenew yearly.",
};
const AI = {
  name: "Example AI",
  legalName: "Example AI Inc.",
  country: "US",
  area: "ai_language",
  purpose: { en: "Answers questions." },
  transfer: "dpf",
  retentionDays: 30,
  noTraining: true,
};

// Each test signs in up to three team members (password hashing): slow on a busy machine.
describe("the provider register", { timeout: 60_000 }, () => {
  it("is added, changed and removed by operations, read by the auditor, closed to the rest, logged", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const support = await member(["support"]);

    const start = (await auditor.get("/api/providers")).json();
    expect(start).toMatchObject({ providers: [], languages: ["en", "de", "fr", "es", "it", "et"], deepl: false });
    expect(start.areas[0]).toBe("hosting");
    expect(start.transfers).toEqual(["eea", "adequacy", "dpf", "scc", "dpf_scc"]);
    expect((await support.get("/api/providers")).statusCode).toBe(403);
    expect((await auditor.post("/api/providers", HOST)).statusCode).toBe(403);
    expect((await support.post("/api/providers", HOST)).statusCode).toBe(403);

    const added = await ops.post("/api/providers", HOST);
    expect(added.statusCode, added.body).toBe(200);
    expect(added.json().annex3).toBe(false);
    const host = added.json().providers[0];
    expect(host).toMatchObject({
      id: added.json().id,
      position: 0,
      name: "Example Cloud",
      country: "FR",
      inPrivacy: true,
      active: true,
      dpaSubProcessor: false,
      // One line each; empty languages are left out.
      purpose: { en: "Runs the servers and keeps the backups.", de: "Betreibt die Server." },
      // The internal fields are the console's own.
      dpaSince: "2026-01-15",
      note: "Contract in the folder.\nRenew yearly.",
      retentionDays: null,
      noTraining: false,
    });
    // As the portal reads it.
    const [row] = await sql<
      { updatedBy: string | null; purpose: Record<string, string> }[]
    >`select updated_by, purpose from platform_providers where id = ${host.id}`;
    expect(row).toEqual({
      updatedBy: null,
      purpose: { en: "Runs the servers and keeps the backups.", de: "Betreibt die Server." },
    });

    // Areas in the privacy policy's order, then position: the AI provider follows the host, the second host goes last in its area.
    await ops.post("/api/providers", AI);
    const second = (
      await ops.post("/api/providers", { ...HOST, name: "Backup Host", purpose: { en: "Keeps copies." } })
    ).json();
    expect(second.providers.map((p: { name: string; position: number }) => [p.name, p.position])).toEqual([
      ["Example Cloud", 0],
      ["Backup Host", 1],
      ["Example AI", 0],
    ]);

    const changed = await ops.put(`/api/providers/${host.id}`, { ...HOST, transfer: "scc", inPrivacy: false });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json().providers[0]).toMatchObject({ id: host.id, transfer: "scc", inPrivacy: false, position: 0 });
    expect((await auditor.put(`/api/providers/${host.id}`, HOST)).statusCode).toBe(403);

    expect((await auditor.del(`/api/providers/${host.id}`)).statusCode).toBe(403);
    const gone = await ops.del(`/api/providers/${host.id}`);
    expect(gone.statusCode).toBe(200);
    expect(gone.json().providers.map((p: { name: string }) => p.name)).toEqual(["Backup Host", "Example AI"]);
    expect((await ops.del(`/api/providers/${host.id}`)).statusCode).toBe(404);
    expect((await ops.put(`/api/providers/${host.id}`, HOST)).statusCode).toBe(404);
    expect((await ops.del("/api/providers/not-a-uuid")).statusCode).toBe(400);

    const log = await audit(ops.id);
    expect(log.map((a) => a.action)).toEqual([
      "provider_added",
      "provider_added",
      "provider_added",
      "provider_changed",
      "provider_removed",
    ]);
    expect(log[3]!.detail).toEqual({
      id: host.id,
      name: "Example Cloud",
      changed: ["transfer", "inPrivacy"],
      transfer: "scc",
      inPrivacy: false,
    });
    expect(log[4]!.detail).toMatchObject({ id: host.id, name: "Example Cloud", dpaSubProcessor: false });
  });

  it("says when a change touches Annex 3: a row that is or was a sub-processor", async () => {
    const ops = await member(["operations"]);
    const sub = {
      ...HOST,
      dpaSubProcessor: true,
      dpaService: "Hosting of the platform",
      dpaLocation: "France",
      dpaWhen: "",
    };
    const added = (await ops.post("/api/providers", sub)).json();
    expect(added.annex3).toBe(true);
    expect(added.providers[0]).toMatchObject({
      dpaSubProcessor: true,
      dpaService: "Hosting of the platform",
      dpaLocation: "France",
      dpaWhen: null,
    });
    // Deactivated: still an Annex 3 change.
    expect((await ops.put(`/api/providers/${added.id}`, { ...sub, active: false })).json().annex3).toBe(true);
    // No longer a sub-processor: it was one.
    expect((await ops.put(`/api/providers/${added.id}`, { ...sub, dpaSubProcessor: false })).json().annex3).toBe(true);
    // Neither before nor after.
    expect(
      (await ops.put(`/api/providers/${added.id}`, { ...sub, dpaSubProcessor: false, name: "Renamed" })).json().annex3,
    ).toBe(false);
    expect((await ops.put(`/api/providers/${added.id}`, sub)).json().annex3).toBe(true);
    expect((await ops.del(`/api/providers/${added.id}`)).json().annex3).toBe(true);
    const plain = (await ops.post("/api/providers", AI)).json();
    expect((await ops.del(`/api/providers/${plain.id}`)).json().annex3).toBe(false);
  });

  it("refuses what the table's checks would refuse, and HTML", async () => {
    const ops = await member(["operations"]);
    const bad = async (patch: Record<string, unknown>) =>
      (await ops.post("/api/providers", { ...AI, ...patch })).statusCode;
    expect(await bad({ privacyUrl: "http://example.test/privacy" })).toBe(400);
    expect(await bad({ privacyUrl: "javascript:alert(1)" })).toBe(400);
    expect(await bad({ privacyUrl: `https://example.test/${"x".repeat(500)}` })).toBe(400);
    expect(await bad({ country: "USA" })).toBe(400);
    expect(await bad({ country: "1A" })).toBe(400);
    expect(await bad({ area: "everything" })).toBe(400);
    expect(await bad({ transfer: "hope" })).toBe(400);
    expect(await bad({ name: " " })).toBe(400);
    expect(await bad({ name: "x".repeat(121) })).toBe(400);
    expect(await bad({ legalName: "x".repeat(201) })).toBe(400);
    expect(await bad({ address: "x".repeat(301) })).toBe(400);
    expect(await bad({ retentionDays: -1 })).toBe(400);
    expect(await bad({ retentionDays: 1.5 })).toBe(400);
    expect(await bad({ purpose: {} })).toBe(400);
    expect(await bad({ purpose: { de: "Nur Deutsch." } })).toBe(400);
    expect(await bad({ purpose: { en: "x".repeat(501) } })).toBe(400);
    expect(await bad({ purpose: { en: "Fine.", deu: "Drei Buchstaben." } })).toBe(400);
    expect(await bad({ purpose: { en: "Fine.", DE: "Gross." } })).toBe(400);
    expect(await bad({ purpose: { en: "<b>Bold</b>" } })).toBe(400);
    expect(await bad({ name: "<script>alert(1)</script>" })).toBe(400);
    expect(await bad({ note: "x".repeat(1001) })).toBe(400);
    expect(await bad({ dpaSince: "15.01.2026" })).toBe(400);
    expect(await bad({ dpaSubProcessor: true })).toBe(400);
    expect(await bad({ dpaSubProcessor: true, dpaService: "Answers" })).toBe(400);
    expect(await bad({ dpaService: "x".repeat(301) })).toBe(400);
    expect(await bad({ updatedBy: "00000000-0000-0000-0000-000000000000" })).toBe(400);
    // Text that only looks like a tag's neighbour stays.
    expect(await bad({ purpose: { en: "Up to 3 < 5 answers & more." }, country: "EU", retentionDays: 0 })).toBe(200);
    expect(await sql`select 1 from platform_providers`).toHaveLength(1);
  });

  it("translates the English purpose with DeepL for the form, saving nothing", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    expect((await ops.post("/api/providers/translate", { text: "Answers questions." })).json().error).toBe(
      "deepl_not_configured",
    );
    await sql`insert into platform_deepl (id, api_key) values (true, ${sealSecret(CONSOLE_KEY, DEEPL_KEY)}) on conflict (id) do update set api_key = excluded.api_key`;
    expect((await ops.get("/api/providers")).json().deepl).toBe(true);
    expect((await auditor.post("/api/providers/translate", { text: "Answers questions." })).statusCode).toBe(403);
    expect((await ops.post("/api/providers/translate", { text: " " })).statusCode).toBe(400);
    expect((await ops.post("/api/providers/translate", { text: "<i>x</i>" })).statusCode).toBe(400);

    deeplRequests.length = 0;
    const res = await ops.post("/api/providers/translate", { text: "Answers questions & {product} tasks." });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({
      purpose: {
        de: "DE: Answers questions & {product} tasks.",
        fr: "FR: Answers questions & {product} tasks.",
        es: "ES: Answers questions & {product} tasks.",
        it: "IT: Answers questions & {product} tasks.",
        et: "ET: Answers questions & {product} tasks.",
      },
      failed: [],
    });
    // Formal in German, French and Spanish, informal in Italian, Estonian as DeepL writes it.
    expect(deeplRequests.map((q) => [q.source_lang, q.target_lang, q.formality ?? null])).toEqual([
      ["EN", "DE", "prefer_more"],
      ["EN", "FR", "prefer_more"],
      ["EN", "ES", "prefer_more"],
      ["EN", "IT", "prefer_less"],
      ["EN", "ET", null],
    ]);
    expect(await sql`select 1 from platform_providers`).toHaveLength(0);

    // A language DeepL fails on comes back as failed; all failing is an error.
    deeplDown = new Set(["IT"]);
    const partly = (await ops.post("/api/providers/translate", { text: "Hosting." })).json();
    expect(Object.keys(partly.purpose)).toEqual(["de", "fr", "es", "et"]);
    expect(partly.failed).toEqual([{ language: "it", error: "DeepL answered 503" }]);
    deeplDown = new Set(["DE", "FR", "ES", "IT", "ET"]);
    const failed = await ops.post("/api/providers/translate", { text: "Hosting." });
    expect([failed.statusCode, failed.json().error]).toEqual([502, "deepl_failed"]);
  });

  it("counts the register's sub-processors as the agreement's on the operator page", async () => {
    const ops = await member(["operations"]);
    const before = (await ops.get("/api/operator")).json();
    await ops.post("/api/providers", { ...HOST, dpaSubProcessor: true, dpaService: "Hosting", dpaLocation: "France" });
    const after = (await ops.get("/api/operator")).json();
    expect(after.registerSubProcessors).toBe(1);
    if (!before.operator.dpaSubProcessors?.length) expect(before.openPoints).toContain("dpaSubProcessors");
    expect(after.openPoints).not.toContain("dpaSubProcessors");
  });

  it("says the portal is outdated while its table is missing", async () => {
    const ops = await member(["operations"]);
    await sql`alter table platform_providers rename to platform_providers_away`;
    try {
      const res = await ops.get("/api/providers");
      expect([res.statusCode, res.json().error]).toEqual([409, "portal_outdated"]);
      expect((await ops.post("/api/providers", AI)).json().error).toBe("portal_outdated");
      expect((await ops.put("/api/providers/00000000-0000-4000-8000-000000000000", AI)).json().error).toBe(
        "portal_outdated",
      );
      expect((await ops.del("/api/providers/00000000-0000-4000-8000-000000000000")).json().error).toBe(
        "portal_outdated",
      );
      // The operator page still opens.
      expect((await ops.get("/api/operator")).json().registerSubProcessors).toBe(0);
    } finally {
      await sql`alter table platform_providers_away rename to platform_providers`;
    }
  });
});
