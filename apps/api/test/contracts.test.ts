// Exercises “contracts and restrictions (portal ADR 0267)” with in-process HTTP requests.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";
import { FakePortal } from "./portal-worker.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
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
  portal = new FakePortal(sql).start();
});
afterAll(async () => {
  portal.stop();
  await app.close();
  await end();
});
beforeEach(() => portal.handlers.clear());

async function member(roles: Role[]) {
  const email = `contracts${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Operator ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    email,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
  };
}
async function organisation() {
  const slug = `contracts-org-${++n}-${Date.now()}`;
  return (
    await sql<{ id: string }[]>`insert into tenants (slug, name) values (${slug}, ${`Org ${n}`}) returning id`
  )[0]!.id;
}
// fixed clock: whole days ahead or back as the tests name them, far from any boundary
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const FACTS = "Courses copied from another provider without its consent.";

describe("contracts and restrictions (portal ADR 0267)", () => {
  it("imposes a restriction with its reasons, has the portal mail it, and lifts it again", async () => {
    const org = await organisation();
    const ops = await member(["operations"]);
    const support = await member(["support"]);
    portal.on("organisation_restriction_notice", (job) => ({ result: { ...job.payload, told: 2 } }));
    const restrict = (body: object) => ops.post(`/api/organisations/${org}/restrictions`, body);

    expect(
      (
        await support.post(`/api/organisations/${org}/restrictions`, {
          kind: "catalogue_hidden",
          facts: FACTS,
          rule: "Terms § 5(1)",
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await restrict({ kind: "catalogue_hidden", facts: FACTS, rule: "Terms § 5(1)", effectiveOn: day(-2) })).json()
        .error,
    ).toBe("restriction_past");
    const res = await restrict({ kind: "catalogue_hidden", facts: FACTS, rule: "Terms § 5(1)" });
    expect(res.statusCode, res.body).toBe(201);
    const { id, mail } = res.json();
    expect(mail).toMatchObject({ status: "done", told: true });
    expect(portal.seen.find((j) => j.kind === "organisation_restriction_notice")).toMatchObject({
      payload: { restrictionId: id, event: "imposed" },
      requestedBy: ops.email,
    });
    expect((await restrict({ kind: "catalogue_hidden", facts: FACTS, rule: "Terms § 5(1)" })).json().error).toBe(
      "restriction_exists",
    );

    // A termination needs 30 days' notice, or a reason why it can't wait.
    expect(
      (await restrict({ kind: "termination", facts: FACTS, rule: "Terms § 12(4)", effectiveOn: day(10) })).json().error,
    ).toBe("termination_notice");
    const urgent = await restrict({
      kind: "termination",
      facts: FACTS,
      rule: "Terms § 12(4)",
      effectiveOn: day(10),
      withoutNoticeBecause: "A court ordered the content removed.",
    });
    expect(urgent.statusCode, urgent.body).toBe(201);

    // The portal's mail can fail; the decision stands.
    portal.on("organisation_restriction_notice", () => ({ error: "mail_failed" }));
    const lifted = await ops.post(`/api/organisations/${org}/restrictions/${id}/lift`, {
      note: "The provider confirmed its consent.",
    });
    expect(lifted.statusCode, lifted.body).toBe(200);
    expect(lifted.json().mail).toMatchObject({ status: "failed", told: false, code: "mail_failed" });
    expect((await ops.post(`/api/organisations/${org}/restrictions/${id}/lift`, {})).statusCode).toBe(404);

    const read = await ops.get(`/api/organisations/${org}/contracts`);
    expect(read.statusCode, read.body).toBe(200);
    const view = read.json();
    expect(view.restrictions).toHaveLength(2);
    expect(view.restrictions.find((r: { id: string }) => r.id === id)).toMatchObject({
      kind: "catalogue_hidden",
      facts: FACTS,
      imposedBy: ops.email,
      liftedBy: ops.email,
      liftNote: "The provider confirmed its consent.",
    });
    expect(view.restrictions.find((r: { kind: string }) => r.kind === "termination").rule).toContain(
      "Without the usual notice because: A court ordered",
    );
    const [audit] = await sql<{ count: string }[]>`
      select count(*) from audit_log where tenant_id = ${org} and action in ('operator.restriction_imposed', 'operator.restriction_lifted')`;
    expect(Number(audit!.count)).toBe(3);
  });

  it("lists open switches and records the erasure only after the retrieval period", async () => {
    const org = await organisation();
    const ops = await member(["operations"]);
    const [s] = await sql<{ id: string }[]>`
      insert into organisation_switch_requests (tenant_id, switch_at, transition_until, retrieve_until)
      values (${org}, now(), now() + interval '30 days', now() + interval '60 days') returning id`;
    const id = s!.id;
    expect((await ops.post(`/api/switch-requests/${id}/erased`)).json().error).toBe("retrieval_running");
    await sql`update organisation_switch_requests
      set switch_at = now() - interval '70 days', transition_until = now() - interval '40 days', retrieve_until = now() - interval '1 day' where id = ${id}`;
    const open = (await ops.get("/api/switch-requests")).json().switches.find((x: { id: string }) => x.id === id);
    expect(open).toMatchObject({ tenantId: org, due: true });
    expect((await ops.post(`/api/switch-requests/${id}/erased`)).statusCode).toBe(200);
    expect((await ops.get("/api/switch-requests")).json().switches.some((x: { id: string }) => x.id === id)).toBe(
      false,
    );
    expect((await ops.get(`/api/organisations/${org}/contracts`)).json().switching[0].erasedAt).not.toBeNull();
  });
});
