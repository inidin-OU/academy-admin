/*
 * Organisations' sign-ups whose email didn't arrive (the portal's ADR 0453): the console lists them
 * through the portal's console_organisation_signups() and orders resend, extend, activate or reject
 * as platform jobs.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { stateOf } from "../src/organisation-signups.js";
import { connect } from "./db.js";
import { FakePortal } from "./portal-worker.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

const config = { ...loadConfig(), logLevel: "silent" as const, consoleKey: Buffer.alloc(32, 9) };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
let n = 0;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `s${++n}-${Date.now()}@example.test`;
  const { id, startPassword } = await new Auth(db.admin, config).createStaff(email, `Operator ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    id,
    email,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    del: (url: string) => app.inject({ method: "DELETE", url, headers: { cookie, origin } }),
  };
}

/** A sign-up waiting as the portal keeps it. */
async function waiting(opts: { claimedAgo?: string; expiresIn?: string; betaCode?: string } = {}) {
  const slug = `wait-${++n}-${Date.now()}`;
  const [s] = await sql<{ id: string }[]>`
    insert into organisation_signups (token_hash, email, request, password_hash, beta_code, expires_at, claimed_at)
    values (${randomBytes(32).toString("hex")}, ${`owner@${slug}.test`},
      ${sql.json({ tenantSlug: slug, tenantName: `Org ${slug}`, ownerName: "Olga Owner", kind: "business", region: "eu", locale: "en", acceptTerms: true, ownerAdult: true })},
      ${"$argon2id$secret-hash"}, ${opts.betaCode ?? null}, now() + ${opts.expiresIn ?? "20 hours"}::interval,
      ${opts.claimedAgo ? sql`now() - ${opts.claimedAgo}::interval` : null})
    returning id`;
  return { id: s!.id, slug, email: `owner@${slug}.test` };
}

describe("unconfirmed sign-ups", () => {
  it("know their state", () => {
    const now = Date.parse("2026-11-23T12:00:00Z");
    const at = (min: number) => new Date(now + min * 60_000);
    expect(stateOf({ expiresAt: at(20 * 60), claimedAt: null }, now)).toBe("waiting");
    expect(stateOf({ expiresAt: at(60), claimedAt: null }, now)).toBe("expiring");
    expect(stateOf({ expiresAt: at(-1), claimedAt: null }, now)).toBe("expired");
    expect(stateOf({ expiresAt: at(60), claimedAt: at(-2) }, now)).toBe("confirming");
    expect(stateOf({ expiresAt: at(60), claimedAt: at(-30) }, now)).toBe("stuck");
  });

  it("are listed for operations without token, hashes or beta code, and the core role can't read the table", async () => {
    const s = await waiting({ betaCode: "K7M2PQRSTV23" });
    const ops = await member(["operations"]);
    const res = await ops.get("/api/organisation-signups");
    expect(res.statusCode, res.body).toBe(200);
    const row = res.json().signups.find((r: { id: string }) => r.id === s.id);
    expect(row).toMatchObject({
      email: s.email,
      slug: s.slug,
      organisationName: `Org ${s.slug}`,
      betaCodeUsed: true,
      state: "waiting",
      openJob: null,
    });
    expect(res.body).not.toMatch(/token|password|argon2|K7M2PQRSTV23/i);
    expect((await (await member(["support"])).get("/api/organisation-signups")).statusCode).toBe(403);
    await expect(db.core`select * from organisation_signups limit 1`).rejects.toMatchObject({ code: "42501" });
  });

  it("send the link again, extend and reject as the portal's jobs, logged in the console", async () => {
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const s = await waiting();
    expect((await auditor.post(`/api/organisation-signups/${s.id}/resend`)).statusCode).toBe(403);
    const portal = new FakePortal(sql).start();
    try {
      portal.on("organisation_signup_resend", (j) => ({
        result: { signupId: j.payload.signupId, expiresAt: new Date().toISOString() },
      }));
      portal.on("organisation_signup_extend", (j) => ({
        result: { signupId: j.payload.signupId, expiresAt: new Date().toISOString() },
      }));
      portal.on("organisation_signup_reject", async (j) => {
        await sql`delete from organisation_signups where id = ${String(j.payload.signupId)}`;
        return { result: { signupId: j.payload.signupId, deleted: true } };
      });
      const resent = await ops.post(`/api/organisation-signups/${s.id}/resend`);
      expect(resent.statusCode, resent.body).toBe(200);
      expect(resent.json().job).toMatchObject({ kind: "organisation_signup_resend", status: "done" });
      expect((await ops.post(`/api/organisation-signups/${s.id}/extend`)).statusCode).toBe(200);
      expect((await ops.del(`/api/organisation-signups/${s.id}`)).statusCode).toBe(200);
      expect((await ops.post(`/api/organisation-signups/${s.id}/extend`)).json().error).toBe("not_found");
      // The payloads name the request only.
      for (const j of portal.seen.filter((j) => j.kind.startsWith("organisation_signup_")))
        expect(j.payload).toEqual({ signupId: s.id });
    } finally {
      portal.stop();
    }
    const log = await sql<{ action: string; detail: Record<string, unknown> }[]>`
      select action, detail from admin.audit where staff_id = ${ops.id} and action like 'organisation_signup_%' order by id`;
    expect(log.map((l) => l.action)).toEqual([
      "organisation_signup_resend_asked",
      "organisation_signup_extend_asked",
      "organisation_signup_reject_asked",
    ]);
    expect(log[0]!.detail).toMatchObject({ signupId: s.id, slug: s.slug });
  });

  it("activate only with a reason, the check confirmed and a fresh second step, once at a time", async () => {
    const ops = await member(["operations"]);
    const s = await waiting();
    const url = `/api/organisation-signups/${s.id}/activate`;
    const reason = "Called the customer back at the number on the invoice, ticket 4711";
    expect((await ops.post(url, { reason: "too short", checked: true })).json().error).toBe("validation_failed");
    expect((await ops.post(url, { reason })).json().error).toBe("validation_failed");
    const stale = await member(["admin"]);
    await sql`update admin.sessions set second_step_at = now() - interval '1 hour' where staff_id = ${stale.id}`;
    expect((await stale.post(url, { reason, checked: true })).json().error).toBe("fresh_step_required");

    // An order already on its way: a second one waits for it.
    await sql`insert into platform_jobs (kind, payload, requested_by) values ('organisation_signup_resend', ${sql.json({ signupId: s.id })}, 'someone@example.test')`;
    expect((await ops.post(url, { reason, checked: true })).json().error).toBe("signup_job_open");
    const listed = (await ops.get("/api/organisation-signups"))
      .json()
      .signups.find((r: { id: string }) => r.id === s.id);
    expect(listed.openJob).toBe("organisation_signup_resend");
    await sql`delete from platform_jobs where kind = 'organisation_signup_resend' and payload->>'signupId' = ${s.id} and status = 'queued'`;

    const portal = new FakePortal(sql).start();
    try {
      portal.on("organisation_signup_activate", (j) =>
        j.payload.reason === reason
          ? {
              result: {
                signupId: s.id,
                tenantId: "00000000-0000-4000-8000-000000000001",
                slug: s.slug,
                password: true,
                invited: false,
              },
            }
          : { error: "validation_failed" },
      );
      const done = await ops.post(url, { reason, checked: true });
      expect(done.statusCode, done.body).toBe(200);
      expect(done.json().job.result).toMatchObject({ slug: s.slug, password: true });
      expect(portal.seen.at(-1)!.payload).toEqual({ signupId: s.id, reason });
      // The portal refused a second one: the console's code for it.
      portal.on("organisation_signup_activate", () => ({
        error: "signup_gone",
        detail: "this sign-up is no longer there",
      }));
      expect((await ops.post(url, { reason, checked: true })).json().error).toBe("signup_gone");
    } finally {
      portal.stop();
    }
    const [entry] = await sql<{ detail: Record<string, unknown> }[]>`
      select detail from admin.audit where staff_id = ${ops.id} and action = 'organisation_signup_activate_asked' order by id limit 1`;
    expect(entry!.detail).toMatchObject({ signupId: s.id, reason });
  });

  it("show a claimed request left behind as stuck", async () => {
    const s = await waiting({ claimedAgo: "1 hour" });
    const ops = await member(["operations"]);
    const row = (await ops.get("/api/organisation-signups")).json().signups.find((r: { id: string }) => r.id === s.id);
    expect(row.state).toBe("stuck");
  });
});
