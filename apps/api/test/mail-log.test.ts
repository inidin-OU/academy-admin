/**
 * Logs → Mail log (migration 0055, ADR 0050): the entry keeps the recipient's domain only and drops what doesn't fit,
 * a failed or deferred send is also an error event, the sweep takes what is past its days, and only admins and
 * auditors read, every reading logged.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { entryOf, failureOf, logMail, messageHash, recipientDomain } from "../src/mail-log.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

describe("a mail log entry", () => {
  it("keeps the recipient's domain, never the address", () => {
    expect(recipientDomain("Person.Name@Example.COM")).toBe("example.com");
    expect(recipientDomain('"A B" <a@mail.example.org>')).toBe("mail.example.org");
    expect(recipientDomain("a@bücher.example")).toBe("xn--bcher-kva.example");
    expect(recipientDomain("no address")).toBeNull();
    expect(recipientDomain("a@")).toBeNull();
  });

  it("tells a passing failure from a refusal", () => {
    expect(failureOf(Object.assign(new Error("try later"), { responseCode: 451 }))).toEqual({
      result: "deferred",
      code: "smtp:451",
    });
    expect(failureOf(Object.assign(new Error("no such user"), { responseCode: 550 }))).toEqual({
      result: "failed",
      code: "smtp:550",
    });
    expect(failureOf(Object.assign(new Error("refused"), { code: "ECONNECTION" }))).toEqual({
      result: "deferred",
      code: "ECONNECTION",
    });
    expect(failureOf(Object.assign(new Error("bad login"), { code: "EAUTH" }))).toEqual({
      result: "failed",
      code: "EAUTH",
    });
    expect(failureOf(new Error("Microsoft 365 sendMail failed (429 TooManyRequests): slow down"))).toEqual({
      result: "deferred",
      code: "m365:429",
    });
    expect(failureOf(new Error("Microsoft 365 sign-in failed (401): bad secret"))).toEqual({
      result: "failed",
      code: "m365:401",
    });
  });

  it("names an unnamed kind `other` and hashes the Message-ID", () => {
    const e = entryOf({ to: "x@example.com", kind: "Not A Key" }, "smtp", { result: "sent", messageId: "<1@h>" });
    expect(e).toMatchObject({ kind: "other", domain: "example.com", result: "sent", tenant: null });
    expect(e.messageHash).toBe(messageHash("<1@h>"));
    expect(e.messageHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("the mail log", () => {
  const config = { ...loadConfig(), logLevel: "silent" as const };
  let sql: Sql;
  let db: Db;
  let end: () => Promise<void>;
  let app: FastifyInstance;
  let n = 0;
  const kind = `test_${randomBytes(4).toString("hex")}`;
  const domain = `mail-${randomBytes(4).toString("hex")}.example`;

  beforeAll(async () => {
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    app = await buildApp(config, db);
  });
  afterAll(async () => {
    await sql`delete from platform.mail_log where kind like ${`${kind}%`}`;
    await sql`delete from platform.ops_events where component = 'console-mail' and msg like ${`%${kind}%`}`;
    await app.close();
    await end();
  });

  async function member(roles: Role[]) {
    const email = `mail-log${++n}-${randomBytes(3).toString("hex")}@example.test`;
    const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Reader ${n}`, roles);
    const origin = config.origin;
    const post = (url: string, payload: object, cookie = "") =>
      app.inject({ method: "POST", url, payload, headers: { origin, ...(cookie ? { cookie } : {}) } });
    const login = (await post("/api/auth/login", { email, password: startPassword })).json();
    const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
    const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
    const cookie = String(done.headers["set-cookie"]).split(";")[0] ?? "";
    return { get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }) };
  }

  it("keeps the console's entries through its core role, and a failure also as an event", async () => {
    const tenantId = randomUUID();
    const to = `someone@${domain}`;
    await logMail(db.core, entryOf({ to, kind, tenantId }, "smtp", { result: "sent", messageId: "<a@b>" }));
    await logMail(
      db.core,
      entryOf({ to, kind }, "smtp", { ...failureOf({ responseCode: 550 }), error: "550 rejected for (address)" }),
    );
    const rows = await sql<{ domain: string; result: string; tenantId: string | null; code: string | null }[]>`
      select domain, result, tenant_id, code from platform.mail_log where kind = ${kind} order by id`;
    expect(rows).toEqual([
      { domain, result: "sent", tenantId, code: null },
      { domain, result: "failed", tenantId: null, code: "smtp:550" },
    ]);
    const [event] = await sql<{ level: string; code: string; count: string }[]>`
      select level, code, count::text from platform.ops_events where component = 'console-mail' and msg like ${`%${kind}%`}`;
    expect(event).toEqual({ level: "error", code: "smtp:550", count: "1" });
  });

  it("drops an entry with an address or a wrong field, and never writes another sender's line", async () => {
    const bad = (e: Record<string, unknown>) =>
      sql<{ kept: boolean }[]>`select platform.mail_log_keep('console', ${JSON.stringify(e)}::text::jsonb) as kept`;
    const fine = { kind: `${kind}_x`, domain, route: "smtp", result: "sent" };
    expect((await bad(fine))[0]?.kept).toBe(true);
    expect((await bad({ ...fine, domain: `a@${domain}` }))[0]?.kept).toBe(false);
    expect((await bad({ ...fine, error: `refused for a@${domain}` }))[0]?.kept).toBe(false);
    expect((await bad({ ...fine, result: "lost" }))[0]?.kept).toBe(false);
    await expect(db.core`select platform.mail_log_portal(${JSON.stringify(fine)}::text::jsonb)`).rejects.toThrow();
    await expect(
      db.core`select platform.mail_log_keep('site', ${JSON.stringify(fine)}::text::jsonb)`,
    ).rejects.toThrow();
  });

  it("sweeps what is past its days", async () => {
    await sql`insert into platform.mail_log (at, app, kind, domain, route, result)
      values (now() - interval '31 days', 'portal', ${`${kind}_old`}, ${domain}, 'smtp', 'sent')`;
    const [swept] = await sql<{ n: number }[]>`select platform.mail_log_sweep(30) as n`;
    expect(swept?.n).toBeGreaterThanOrEqual(1);
    const [left] = await sql<
      { n: number }[]
    >`select count(*)::int as n from platform.mail_log where kind = ${`${kind}_old`}`;
    expect(left?.n).toBe(0);
  });

  it("lets admins and auditors read with filters and per day, and logs the reading", async () => {
    const auditor = await member(["auditor"]);
    const ops = await member(["operations"]);
    expect((await ops.get("/api/logs/mail")).statusCode).toBe(403);
    const list = await auditor.get(`/api/logs/mail?days=1&kind=${kind}&domain=${domain}`);
    expect(list.statusCode).toBe(200);
    const page = list.json();
    expect(page.lines.map((l: { result: string }) => l.result)).toEqual(["failed", "sent"]);
    expect(page.lines[1].tenant).not.toHaveProperty("name");
    expect((await auditor.get(`/api/logs/mail?domain=a@${domain}`)).statusCode).toBe(400);
    const days = (await auditor.get(`/api/logs/mail/days?days=7&kind=${kind}`)).json();
    expect(days.counts).toHaveLength(1);
    expect(days.counts[0]).toMatchObject({ sent: 1, deferred: 0, failed: 1 });
    const [read] = await sql<{ detail: { filters: string[] } }[]>`
      select detail from admin.audit where action = 'mail_log_read' order by at desc limit 1`;
    expect(read?.detail.filters).toEqual(["kind"]);
    expect(JSON.stringify(read?.detail)).not.toContain(kind);
  }, 90_000);
});
