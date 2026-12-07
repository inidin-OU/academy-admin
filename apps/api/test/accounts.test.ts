/*
 * The platform's accounts (ADR 0022): each role sees what its task needs. Administrators and auditors
 * list them without a purpose and without a log entry; operations sees figures; an administrator acts
 * without a purpose and the action is logged; support acts only from the ticket the account reported,
 * and opens a ticket for an account by its exact address without saying whether one exists.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { FakePortal } from "./portal-worker.js";

const config = { ...loadConfig(), logLevel: "silent" as const, consoleKey: Buffer.alloc(32, 9) };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let portal: FakePortal;
const origin = config.origin;
let n = 0;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
  portal = new FakePortal(sql)
    .on("ticket_answered", () => ({ result: { told: true, status: "open" } }))
    .on("access_link", () => ({ result: { purpose: "reset", emailed: true } }))
    .on("sign_out", () => ({ result: { signedOut: true, told: true } }))
    .start();
});
afterAll(async () => {
  portal.stop();
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `acc${++n}-${Date.now()}@example.test`;
  const { id, startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    id,
    get: (url: string, headers: Record<string, string> = {}) =>
      app.inject({ method: "GET", url, headers: { ...headers, cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
  };
}

/** A platform account (no organisation), registered and confirmed. */
async function platformAccount(name = `Free ${++n}`) {
  const email = `free${++n}-${Date.now()}@example.test`;
  const [a] = await sql<{ id: string }[]>`
    insert into accounts (email, name, email_verified_at) values (${email}, ${name}, now()) returning id`;
  return { id: a!.id, email, name };
}

/** An organisation's account and membership with the same kind of address: never a platform account. */
async function organisationAccount(email: string) {
  const slug = `org-${++n}-${Date.now()}`;
  const [t] = await sql<
    { id: string }[]
  >`insert into tenants (slug, name) values (${slug}, ${`Org ${n}`}) returning id`;
  const [a] = await sql<{ id: string }[]>`
    insert into accounts (email, name, tenant_id) values (${email}, 'Org Person', ${t!.id}) returning id`;
  await sql`insert into users (tenant_id, email, name, roles, account_id) values (${t!.id}, ${email}, 'Org Person', '{student}', ${a!.id})`;
  return a!.id;
}

const auditOf = (staffId: string, action?: string) =>
  sql<{ action: string; detail: Record<string, unknown> }[]>`
    select action, detail from admin.audit where staff_id = ${staffId} ${action ? sql`and action = ${action}` : sql``} order by id`;

/** What the log holds besides one's own signing in: what was looked at or done. */
const SIGN_IN = new Set(["staff_created", "password_set", "totp_enrolled", "login"]);
const logged = async (staffId: string) => (await auditOf(staffId)).filter((a) => !SIGN_IN.has(a.action));

const search = (q: string) => ({ "x-academy-search": encodeURIComponent(q) });

describe("the list of platform accounts", () => {
  it("is for administrators and auditors, without a purpose or a log entry, with the registration fields only", async () => {
    const admin = await member(["admin"]);
    const auditor = await member(["auditor"]);
    const tag = `reg${++n}${Date.now()}`;
    const a = await platformAccount(`${tag} Ada`);
    const orgAccount = await organisationAccount(`${tag}-member@example.test`);

    for (const role of ["operations", "support", "accounting", "content"] as Role[])
      expect((await (await member([role])).get("/api/accounts")).statusCode, role).toBe(403);

    const listed = (await admin.get("/api/accounts", search(tag))).json();
    expect(listed.accounts.map((x: { accountId: string }) => x.accountId)).toEqual([a.id]);
    expect(listed.accounts.map((x: { accountId: string }) => x.accountId)).not.toContain(orgAccount);
    expect(Object.keys(listed.accounts[0]).sort()).toEqual([
      "accountId",
      "createdAt",
      "email",
      "name",
      "plan",
      "status",
    ]);
    expect(listed.accounts[0]).toMatchObject({ email: a.email, name: a.name, status: "confirmed", plan: "free" });
    expect(listed).toMatchObject({ total: 1, page: 1, pageSize: 50 });
    expect((await auditor.get("/api/accounts", search(tag))).json().total).toBe(1);
    // Without a term: all, newest first.
    const all = (await admin.get("/api/accounts")).json();
    expect(all.total).toBeGreaterThanOrEqual(1);
    expect(all.accounts[0].createdAt >= all.accounts[all.accounts.length - 1].createdAt).toBe(true);
    // The term never in the address; looking leaves no trace in the log.
    expect((await admin.get(`/api/accounts?q=${tag}`)).json().error).toBe("personal_data_in_url");
    expect(await logged(admin.id)).toEqual([]);
    expect(await logged(auditor.id)).toEqual([]);
  }, 60_000);

  it("gives operations figures, without anyone's data", async () => {
    const ops = await member(["operations"]);
    const pro = await platformAccount();
    await sql`insert into platform_plans (account_id, until, note) values (${pro.id}, null, 'test')`;
    await platformAccount();
    const { figures } = (await ops.get("/api/accounts/stats")).json();
    expect(figures.total).toBeGreaterThanOrEqual(2);
    expect(figures.pro).toBeGreaterThanOrEqual(1);
    expect(figures.free).toBe(figures.total - figures.pro);
    expect(figures.newThisMonth).toBeGreaterThanOrEqual(2);
    expect(Object.keys(figures).sort()).toEqual(
      ["active30d", "deletionRequested", "free", "newLastMonth", "newThisMonth", "pro", "total"].sort(),
    );
    expect((await (await member(["support"])).get("/api/accounts/stats")).statusCode).toBe(403);
  }, 60_000);
});

describe("acting on a platform account", () => {
  it("is basic administration for an administrator: no purpose, the action logged", async () => {
    const admin = await member(["admin"]);
    const support = await member(["support"]);
    const a = await platformAccount();
    // One account opened: its registration, second step and Pro; never payments; looking isn't logged.
    expect((await support.get(`/api/accounts/${a.id}`)).statusCode).toBe(403);
    const opened = (await admin.get(`/api/accounts/${a.id}`)).json().account;
    expect(opened).toMatchObject({ accountId: a.id, email: a.email, twoFactor: false, premium: false, source: null });
    expect(opened).not.toHaveProperty("paidCents");
    expect(await logged(admin.id)).toEqual([]);
    expect((await support.post(`/api/accounts/${a.id}/access-link`)).statusCode).toBe(403);
    const sent = await admin.post(`/api/accounts/${a.id}/access-link`);
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json().job.result).toEqual({ purpose: "reset", emailed: true });
    const [entry] = await auditOf(admin.id, "person_access_link_emailed");
    expect(entry!.detail).toMatchObject({ accountId: a.id, email: a.email });
    expect(entry!.detail).not.toHaveProperty("access");
    const orgAccount = await organisationAccount(`org${++n}-${Date.now()}@example.test`);
    expect((await admin.post(`/api/accounts/${orgAccount}/sign-out`)).statusCode).toBe(404);
  }, 60_000);

  it("is support's only from the ticket the account reported, which opens the account", async () => {
    const support = await member(["support"]);
    const operations = await member(["operations"]);
    const a = await platformAccount();
    const b = await platformAccount();
    const [own] = await sql<{ number: string }[]>`
      insert into support_tickets (tenant_id, reporter_account_id, queue, subject, category)
      values (null, ${a.id}, 'platform', 'Locked out', 'access') returning number::text`;
    const ticket = own!.number;
    const head = (t: string) => ({ "x-academy-access-ticket": t });

    expect((await support.get(`/api/learners/${a.id}`)).json().error).toBe("ticket_required");
    expect((await support.get(`/api/learners/${b.id}`, head(ticket))).json().error).toBe("ticket_not_for_account");
    expect((await operations.get(`/api/learners/${a.id}`, head(ticket))).statusCode).toBe(403);
    const opened = (await support.get(`/api/learners/${a.id}`, head(ticket))).json().account;
    expect(opened).toMatchObject({
      accountId: a.id,
      email: a.email,
      status: "confirmed",
      twoFactor: false,
      premium: false,
    });
    expect(opened).not.toHaveProperty("paidCents");
    expect((await auditOf(support.id, "account_opened_from_ticket"))[0]!.detail).toMatchObject({
      accountId: a.id,
      access: { ticket: Number(ticket) },
    });

    expect((await support.post(`/api/learners/${a.id}/sign-out`, { accessNote: "asked by phone" })).json().error).toBe(
      "ticket_required",
    );
    const out = await support.post(`/api/learners/${a.id}/sign-out`, { ticket: Number(ticket) });
    expect(out.statusCode, out.body).toBe(200);
    expect((await auditOf(support.id, "person_signed_out"))[0]!.detail).toMatchObject({
      accountId: a.id,
      access: { purpose: "support_request", ticket: Number(ticket) },
    });
  }, 60_000);
});

describe("a ticket for an account", () => {
  it("opens in the platform's queue for exactly that address, answers the same either way, logs no address", async () => {
    const support = await member(["support"]);
    const a = await platformAccount();
    const sameAddress = `${a.email}`.replace("free", "member");
    await organisationAccount(sameAddress);
    const body = { subject: "Can't sign in", body: "You wrote to us that you can't sign in; we're on it." };

    for (const role of ["operations", "accounting", "auditor"] as Role[])
      expect(
        (await (await member([role])).post("/api/tickets/for-account", { ...body, email: a.email })).statusCode,
      ).toBe(403);

    const hit = await support.post("/api/tickets/for-account", { ...body, email: a.email.toUpperCase() });
    const miss = await support.post("/api/tickets/for-account", { ...body, email: `nobody${n}@example.test` });
    // An organisation's account with an address is no platform account: nothing is opened for it.
    const orgOnly = await support.post("/api/tickets/for-account", { ...body, email: sameAddress });
    for (const r of [hit, miss, orgOnly]) {
      expect(r.statusCode, r.body).toBe(202);
      expect(r.json()).toEqual({ accepted: true });
    }

    const tickets = await sql<{ queue: string; category: string; reporterAccountId: string; status: string }[]>`
      select queue, category, reporter_account_id, status from support_tickets where subject = ${body.subject}`;
    expect(tickets).toEqual([{ queue: "platform", category: "access", reporterAccountId: a.id, status: "open" }]);
    const opened = await auditOf(support.id, "ticket_opened_for_account");
    expect(opened.map((l) => l.detail.accountId)).toEqual([a.id, null, null]);
    expect(JSON.stringify(opened)).not.toContain(a.email);
    expect(JSON.stringify(opened)).not.toContain("nobody");
    expect((await support.post("/api/tickets/for-account", { ...body, email: "not an address" })).statusCode).toBe(400);
  }, 60_000);
});
