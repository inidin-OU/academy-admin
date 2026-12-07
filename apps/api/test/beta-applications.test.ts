/**
 * Settings → Beta applications: the website's beta applications (site.beta_access_requests, the
 * site's migration 0013, copied in test/site-beta-schema.sql) read and answered by operations, read
 * by the auditor, closed to the rest. An invitation makes a code in the portal's beta_codes with a
 * note that names the application only, and puts it on the application for the site to mail; a
 * decline only answers. Once answered, never again; logged without the person.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { codeNote } from "../src/beta-applications.js";
import { loadConfig, type Config } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

let config: Config;
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;

beforeAll(async () => {
  config = { ...loadConfig(), logLevel: "silent" as const };
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await sql`delete from site.beta_access_requests`;
  await sql`delete from beta_codes`;
  await app.close();
  await end();
});
beforeEach(async () => {
  await sql`delete from site.beta_access_requests`;
  await sql`delete from beta_codes`;
});

async function member(roles: Role[]) {
  const email = `ba${++n}-${Date.now()}@example.test`;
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
  };
}

/** As the site keeps an application (its lib/requests.ts), `hours` ago. */
async function apply(email: string, hours = 1, extra: { source?: string; conversation?: string } = {}) {
  const [row] = await sql<{ id: string }[]>`
    insert into site.beta_access_requests (name, email, organisation, message, source, conversation, created_at, confirmation_sent_at)
    values (${`Applicant ${email}`}, ${email}, 'Analytical Engines', 'Courses for the team', ${extra.source ?? "form"}, ${extra.conversation ?? ""},
      now() - make_interval(hours => ${hours}), now() - make_interval(hours => ${hours}))
    returning id`;
  return row!.id;
}

describe("beta applications", { timeout: 60_000 }, () => {
  it("are listed oldest first with the time the site promised, read by the auditor, closed to the rest", async () => {
    const auditor = await member(["auditor"]);
    const support = await member(["support"]);
    const late = await apply("late@example.org", 30);
    const fresh = await apply("fresh@example.org", 2, { source: "assistant", conversation: "Visitor: the beta?" });

    expect((await support.get("/api/beta-applications")).statusCode).toBe(403);
    const view = (await auditor.get("/api/beta-applications")).json();
    expect(view).toMatchObject({
      available: true,
      answerWithinHours: 24,
      counts: { open: 2, overdue: 1, answered: 0 },
    });
    expect(view.applications.map((a: { id: string }) => a.id)).toEqual([late, fresh]);
    expect(view.applications[0]).toMatchObject({
      email: "late@example.org",
      organisation: "Analytical Engines",
      message: "Courses for the team",
      overdue: true,
      confirmed: true,
      answer: null,
      fromAssistant: false,
      conversation: null,
    });
    expect(view.applications[1]).toMatchObject({
      overdue: false,
      fromAssistant: true,
      conversation: "Visitor: the beta?",
    });
    expect((await auditor.post(`/api/beta-applications/${late}/decline`, {})).statusCode).toBe(403);
  });

  it("are answered with a code made in the portal, its note naming the application only, once", async () => {
    const ops = await member(["operations"]);
    const id = await apply("ada@example.org");
    const r = await ops.post(`/api/beta-applications/${id}/invite`, { plan: "business" });
    expect(r.statusCode, r.body).toBe(200);
    const { code } = r.json() as { code: string };
    expect(code).toMatch(/^BETA-[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}$/);

    const codes = await sql<
      { code: string; note: string; plan: string; usedAt: Date | null }[]
    >`select code, note, plan, used_at from beta_codes`;
    expect(codes).toEqual([
      { code: code.replace(/^BETA-|-/g, ""), note: codeNote(id), plan: "business", usedAt: null },
    ]);
    expect(codes[0]!.note).not.toContain("ada");
    const [row] = await sql<{ answer: string; betaCode: string; answeredAt: Date | null; nextAttemptAt: Date }[]>`
      select answer, beta_code, answered_at, next_attempt_at from site.beta_access_requests where id = ${id}`;
    expect(row).toMatchObject({ answer: "invited", betaCode: code });
    expect(row!.answeredAt).not.toBeNull();

    // Once only: a second answer is refused, and no second code is left behind.
    expect((await ops.post(`/api/beta-applications/${id}/invite`, {})).statusCode).toBe(409);
    expect((await ops.post(`/api/beta-applications/${id}/decline`, {})).statusCode).toBe(409);
    expect(await sql`select id from beta_codes`).toHaveLength(1);

    const list = (await ops.get("/api/beta-applications?show=answered")).json();
    expect(list.counts).toMatchObject({ open: 0, answered: 1 });
    expect(list.applications[0]).toMatchObject({ id, answer: "invited", answerSent: false });
    expect(JSON.stringify(list)).not.toContain(code);

    const log = await db.admin<{ action: string; detail: Record<string, unknown> }[]>`
      select action, detail from admin.audit where staff_id = ${ops.id} and action like 'beta_application%' order by at, id`;
    expect(log.map((l) => l.action)).toEqual(["beta_application_invited"]);
    expect(log[0]!.detail).toMatchObject({ application: id, plan: "business" });
    expect(JSON.stringify(log)).not.toContain("ada@");
    expect(JSON.stringify(log)).not.toContain(code);
  });

  it("are declined without a code; an unknown one is not found", async () => {
    const ops = await member(["operations"]);
    const id = await apply("alan@example.org");
    expect((await ops.post(`/api/beta-applications/${id}/decline`, {})).statusCode).toBe(200);
    expect(await sql`select answer, beta_code from site.beta_access_requests where id = ${id}`).toEqual([
      { answer: "declined", betaCode: null },
    ]);
    expect(await sql`select id from beta_codes`).toHaveLength(0);
    expect((await ops.post("/api/beta-applications/00000000-0000-4000-8000-000000000000/invite", {})).statusCode).toBe(
      404,
    );
    expect((await ops.post(`/api/beta-applications/${id}/invite`, { plan: "platinum" })).statusCode).toBe(400);
  });

  it("are reached only through the site's role: the console's own role gets nothing of them", async () => {
    await apply("grace@example.org");
    await expect(db.admin`select email from site.beta_access_requests`).rejects.toMatchObject({ code: "42501" });
    await expect(
      db.admin`update site.beta_access_requests set answer = 'declined', answered_at = now()`,
    ).rejects.toMatchObject({ code: "42501" });
    // And the site's role reads no column it doesn't show, nor the code once written.
    await expect(
      db.admin.begin(async (tx) => {
        await tx`set local role academy_site_beta_reviewer`;
        return tx`select beta_code from site.beta_access_requests`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
  });
});
