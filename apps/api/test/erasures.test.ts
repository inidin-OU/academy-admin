/**
 * Erasures (the portal's ADR 0315, 0316, 0330): organisations due for erasure and the button that
 * erases one (admins and operations, a purpose, the name typed in, the platform job, the console's
 * log); stuck deletions read-only with "Retry now", which only sets them due again.
 */
import { randomUUID } from "node:crypto";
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
  const email = `erasures${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Operator ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const [staff] = await db.admin<{ id: string }[]>`select id from admin.staff where email = ${email}`;
  return {
    id: staff!.id,
    email,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
  };
}
const auditOf = (staffId: string, action: string) =>
  sql<
    { detail: Record<string, unknown> }[]
  >`select detail from admin.audit where staff_id = ${staffId} and action = ${action} order by id`;

/** An organisation that left: its erasure `inDays` from now (negative: due), with `notices` of the two sent. */
async function leaving(inDays: number, notices = 2) {
  const name = `Leaving Org ${++n}`;
  const [t] = await sql<
    { id: string }[]
  >`insert into tenants (slug, name) values (${`leaving-${n}-${Date.now()}`}, ${name}) returning id`;
  const at = (days: number) => new Date(Date.now() + days * 86_400_000);
  await sql`insert into organisation_erasures (tenant_id, basis, source_id, export_ends_at, erase_at, first_notice_at, last_notice_at)
    values (${t!.id}, 'switch', ${randomUUID()}, ${at(inDays - 30)}, ${at(inDays)}, ${notices >= 1 ? at(inDays - 29) : null}, ${notices >= 2 ? at(inDays - 7) : null})`;
  return { id: t!.id, name };
}
const PURPOSE = { accessPurpose: "legal_duty", accessNote: "Terms § 11(3): erase after leaving" };

describe("organisations due for erasure (portal ADR 0315)", () => {
  it("lists the schedule with why and where each stands, for the operations area's readers", async () => {
    const due = await leaving(-1);
    const later = await leaving(10);
    const untold = await leaving(-1, 1);
    const lab = await leaving(-2);
    await sql`insert into lab_nodes (name, tenant_id, token_hash) values (${`own-${n}-${Date.now() % 100000}`}, ${lab.id}, ${randomUUID()})`;
    for (const roles of [["operations"], ["admin"], ["auditor"]] as Role[][]) {
      expect((await (await member(roles)).get("/api/organisations/erasures")).statusCode, roles.join()).toBe(200);
    }
    for (const roles of [["support"], ["content"], ["accounting"]] as Role[][]) {
      expect((await (await member(roles)).get("/api/organisations/erasures")).statusCode, roles.join()).toBe(403);
    }
    const body = (await (await member(["operations"])).get("/api/organisations/erasures")).json();
    expect(body.portalReady).toBe(true);
    const state = (id: string) => body.organisations.find((o: { tenantId: string }) => o.tenantId === id);
    expect(state(due.id)).toMatchObject({ name: due.name, basis: "switch", state: "due", job: null });
    expect(state(due.id).exportEndedAt).toEqual(expect.any(String));
    expect(state(later.id).state).toBe("scheduled");
    expect(state(untold.id).state).toBe("notices_missing");
    expect(state(lab.id).state).toBe("lab_node");
  }, 60_000);

  it("erases a due organisation with the platform job: admins and operations, a purpose, the name typed in, logged", async () => {
    const due = await leaving(-1);
    const later = await leaving(10);
    const untold = await leaving(-1, 1);
    portal.on("erase_organisation", (job) => ({
      result: {
        erased: true,
        erasureId: randomUUID(),
        organisation: due.name,
        basis: "switch",
        members: 3,
        accountsGone: 1,
        files: 4,
        accountingArchived: { marketplace_invoices: 2 },
        told: 1,
        tenant: job.payload.tenantId,
      },
    }));
    const ops = await member(["operations"]);
    const erase = (who: Awaited<ReturnType<typeof member>>, id: string, body: object) =>
      who.post(`/api/organisations/${id}/erase`, body);
    const right = { ...PURPOSE, confirmName: due.name };

    for (const roles of [["support"], ["auditor"], ["accounting"]] as Role[][]) {
      expect((await erase(await member(roles), due.id, right)).statusCode, roles.join()).toBe(403);
    }
    expect((await erase(ops, due.id, { confirmName: due.name })).json().error).toBe("access_purpose_required");
    expect((await erase(ops, due.id, { ...PURPOSE, confirmName: due.name.toUpperCase() })).json().error).toBe(
      "organisation_name_mismatch",
    );
    expect((await erase(ops, due.id, { ...PURPOSE, confirmName: "" })).statusCode).toBe(400);
    expect((await erase(ops, later.id, { ...PURPOSE, confirmName: later.name })).json().error).toBe("erasure_not_due");
    expect((await erase(ops, untold.id, { ...PURPOSE, confirmName: untold.name })).json().error).toBe(
      "erasure_not_told",
    );
    expect((await erase(ops, randomUUID(), { ...PURPOSE, confirmName: "Nobody" })).json().error).toBe(
      "erasure_not_scheduled",
    );
    expect(portal.seen.filter((j) => j.kind === "erase_organisation")).toHaveLength(0);

    const res = await erase(ops, due.id, { ...PURPOSE, confirmName: `  ${due.name} ` });
    expect(res.statusCode, res.body).toBe(200);
    const { job } = res.json();
    expect(job).toMatchObject({
      kind: "erase_organisation",
      status: "done",
      result: { erased: true, accountingArchived: { marketplace_invoices: 2 } },
    });
    expect(portal.seen.find((j) => j.id === job.id)).toMatchObject({
      payload: { tenantId: due.id },
      requestedBy: ops.email,
    });
    // The job's page shows its result.
    expect((await ops.get(`/api/jobs/${job.id}`)).json().job.result).toMatchObject({
      members: 3,
      files: 4,
      accountingArchived: { marketplace_invoices: 2 },
    });
    const [logged] = await auditOf(ops.id, "organisation_erasure_requested");
    expect(logged!.detail).toMatchObject({
      tenantId: due.id,
      organisation: due.name,
      job: job.id,
      access: { purpose: "legal_duty", note: PURPOSE.accessNote, ticket: null },
    });
    // The list shows the latest job and the organisations erased lately.
    const list = (await ops.get("/api/organisations/erasures")).json();
    expect(list.organisations.find((o: { tenantId: string }) => o.tenantId === due.id).job).toMatchObject({
      id: job.id,
      status: "done",
    });
    expect(list.erased.some((j: { id: string }) => j.id === job.id)).toBe(true);
  }, 60_000);

  it("asks once while an erasure is under way, and shows the portal's refusal", async () => {
    const due = await leaving(-1);
    portal.on("erase_organisation", () => "leave");
    const admin = await member(["admin"]);
    const first = await admin.post(`/api/organisations/${due.id}/erase`, { ...PURPOSE, confirmName: due.name });
    expect(first.statusCode, first.body).toBe(202);
    expect(
      (await admin.post(`/api/organisations/${due.id}/erase`, { ...PURPOSE, confirmName: due.name })).json().error,
    ).toBe("erasure_running");
    await portal.finish(first.json().job.id, {
      error: "still_referenced",
      detail: "a record outside the organisation still points to it",
    });
    portal.on("erase_organisation", () => ({
      error: "lab_node",
      detail: "the organisation runs an own lab node: remove it first",
    }));
    const refused = await admin.post(`/api/organisations/${due.id}/erase`, { ...PURPOSE, confirmName: due.name });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toBe("organisation_lab_node");
  }, 30_000);

  /** A ticket of the organisation in the platform's queue, by default an open data_request (the portal's ADR 0439). */
  const ticketFor = async (id: string, category = "data_request", status = "open") => {
    const [account] = await sql<
      { id: string }[]
    >`insert into accounts (email, name, tenant_id, password_hash) values (${`erasure-${++n}@example.test`}, 'Controller', ${id}, 'test') returning id`;
    return (
      await sql<{ number: number }[]>`
      insert into support_tickets (tenant_id, reporter_account_id, queue, subject, category, status)
      values (${id}, ${account!.id}, 'platform', 'Verified controller instruction', ${category}, ${status}) returning number::int`
    )[0]!.number;
  };
  const instruction = { confirmed: true, reference: "Verified controller authorisation in the attached instruction" };

  it("erases earlier on a controller's instruction only with four eyes: one enters it, another confirms it", async () => {
    const later = await leaving(20, 0);
    const other = await leaving(20, 0);
    const ticket = await ticketFor(later.id);
    const wrong = await ticketFor(other.id);
    const privacy = await ticketFor(later.id, "privacy");
    const closed = await ticketFor(later.id, "data_request", "closed");
    const first = await member(["operations"]);
    const second = await member(["admin"]);
    const enter = (who: Awaited<ReturnType<typeof member>>, body: object, id = later.id) =>
      who.post(`/api/organisations/${id}/erasure-instructions`, body);
    const valid = { accessPurpose: "data_request", ticket, confirmName: later.name, ...instruction };

    // Never through the erase route, which a tool can reach.
    expect(
      (
        await first.post(`/api/organisations/${later.id}/erase`, {
          accessPurpose: "data_request",
          ticket,
          confirmName: later.name,
          controllerInstruction: instruction,
        })
      ).json().error,
    ).toBe("erasure_instruction_four_eyes");
    expect((await enter(first, { ...valid, accessPurpose: "legal_duty" })).json().error).toBe(
      "erasure_instruction_required",
    );
    expect((await enter(first, { ...valid, ticket: undefined, accessNote: "Verified instruction" })).json().error).toBe(
      "erasure_instruction_required",
    );
    expect((await enter(first, { ...valid, ticket: wrong })).json().error).toBe("erasure_instruction_ticket");
    // Only an open ticket of the category data_request carries it.
    expect((await enter(first, { ...valid, ticket: privacy })).json().error).toBe("erasure_instruction_category");
    expect((await enter(first, { ...valid, ticket: closed })).json().error).toBe("erasure_instruction_ticket_closed");
    expect((await enter(first, { ...valid, confirmName: "Wrong" })).json().error).toBe("organisation_name_mismatch");
    expect((await enter(first, { ...valid, confirmed: false })).statusCode).toBe(400);
    expect((await enter(first, { ...valid, reference: "short" })).statusCode).toBe(400);
    expect((await enter(first, valid, randomUUID())).json().error).toBe("erasure_not_scheduled");
    expect((await enter(await member(["support"]), valid)).statusCode).toBe(403);
    // Only after a fresh second step: a session without one, and so any tool, is refused.
    const stale = await member(["operations"]);
    await sql`update admin.sessions set second_step_at = now() - interval '1 hour' where staff_id = ${stale.id}`;
    expect((await enter(stale, valid)).json().error).toBe("fresh_step_required");

    const entered = await enter(first, valid);
    expect(entered.statusCode, entered.body).toBe(201);
    const { instruction: waiting } = entered.json();
    expect(waiting).toMatchObject({
      tenantId: later.id,
      organisation: later.name,
      ticket,
      reference: instruction.reference,
      mine: true,
      expired: false,
      requestedBy: { email: first.email },
    });
    // Entered is not erased: no job yet.
    expect(portal.seen.filter((j) => j.payload.tenantId === later.id)).toHaveLength(0);
    expect((await auditOf(first.id, "organisation_erasure_instruction_entered"))[0]!.detail).toMatchObject({
      tenantId: later.id,
      instruction: waiting.id,
      ticket,
      reference: instruction.reference,
      access: { purpose: "data_request", ticket },
    });
    expect((await enter(second, valid)).json().error).toBe("erasure_instruction_pending");
    // The second person sees it waiting, as someone else's.
    expect(
      (await second.get("/api/organisations/erasures"))
        .json()
        .instructions.find((i: { id: string }) => i.id === waiting.id),
    ).toMatchObject({ mine: false, ticket });

    const url = `/api/organisations/erasure-instructions/${waiting.id}/confirm`;
    const confirm = { accessPurpose: "data_request", ticket, confirmName: later.name };
    expect((await first.post(url, confirm)).json().error).toBe("erasure_instruction_same_person");
    expect((await second.post(url, { ...confirm, ticket: privacy })).json().error).toBe("erasure_instruction_required");
    expect((await second.post(url, { ...confirm, confirmName: "Wrong" })).json().error).toBe(
      "organisation_name_mismatch",
    );
    const staleSecond = await member(["admin"]);
    await sql`update admin.sessions set second_step_at = now() - interval '1 hour' where staff_id = ${staleSecond.id}`;
    expect((await staleSecond.post(url, confirm)).json().error).toBe("fresh_step_required");
    // A ticket resolved meanwhile carries it no more.
    await sql`update support_tickets set status = 'resolved' where number = ${ticket}`;
    expect((await second.post(url, confirm)).json().error).toBe("erasure_instruction_ticket_closed");
    await sql`update support_tickets set status = 'waiting' where number = ${ticket}`;
    expect(portal.seen.filter((j) => j.payload.tenantId === later.id)).toHaveLength(0);

    portal.on("erase_organisation", () => ({ result: { erased: true, basis: "controller_instruction" } }));
    const res = await second.post(url, confirm);
    expect(res.statusCode, res.body).toBe(200);
    const job = res.json().job;
    expect(portal.seen.find((j) => j.id === job.id)).toMatchObject({
      payload: { tenantId: later.id, ticket, controllerInstruction: instruction },
      requestedBy: second.email,
    });
    expect((await auditOf(second.id, "organisation_erasure_requested"))[0]!.detail).toMatchObject({
      tenantId: later.id,
      basis: "controller_instruction",
      job: job.id,
      access: { purpose: "data_request", ticket },
      instruction: { id: waiting.id, ticket, reference: instruction.reference, enteredBy: first.id },
    });
    const [row] = await sql<
      { status: string; decidedBy: string; jobId: string }[]
    >`select status, decided_by, job_id from admin.erasure_instructions where id = ${waiting.id}`;
    expect(row).toEqual({ status: "confirmed", decidedBy: second.id, jobId: job.id });
    expect((await second.post(url, confirm)).json().error).toBe("erasure_instruction_decided");
    expect(
      (await second.get("/api/organisations/erasures"))
        .json()
        .instructions.some((i: { id: string }) => i.id === waiting.id),
    ).toBe(false);
  }, 60_000);

  it("withdraws a waiting instruction with why, and one that ran out is not confirmed", async () => {
    const later = await leaving(20, 0);
    const ticket = await ticketFor(later.id);
    const first = await member(["operations"]);
    const second = await member(["operations"]);
    const enter = async () => {
      const res = await first.post(`/api/organisations/${later.id}/erasure-instructions`, {
        accessPurpose: "data_request",
        ticket,
        confirmName: later.name,
        ...instruction,
      });
      expect(res.statusCode, res.body).toBe(201);
      return res.json().instruction.id as string;
    };
    const confirm = (id: string) =>
      second.post(`/api/organisations/erasure-instructions/${id}/confirm`, {
        accessPurpose: "data_request",
        ticket,
        confirmName: later.name,
      });

    const one = await enter();
    expect(
      (await second.post(`/api/organisations/erasure-instructions/${one}/withdraw`, { note: "no" })).statusCode,
    ).toBe(400);
    expect(
      (
        await second.post(`/api/organisations/erasure-instructions/${one}/withdraw`, {
          note: "The controller took it back",
        })
      ).json(),
    ).toEqual({ withdrawn: true });
    expect((await auditOf(second.id, "organisation_erasure_instruction_withdrawn"))[0]!.detail).toMatchObject({
      instruction: one,
      note: "The controller took it back",
    });
    expect((await confirm(one)).json().error).toBe("erasure_instruction_decided");

    const two = await enter();
    await sql`update admin.erasure_instructions set requested_at = now() - interval '8 days' where id = ${two}`;
    expect(
      (await second.get("/api/organisations/erasures")).json().instructions.find((i: { id: string }) => i.id === two),
    ).toMatchObject({ expired: true });
    expect((await confirm(two)).json().error).toBe("erasure_instruction_expired");
    // One that ran out holds no place: it can be entered again.
    const three = await enter();
    expect(three).not.toBe(two);
    expect(
      (await sql<{ status: string }[]>`select status from admin.erasure_instructions where id = ${two}`)[0]!.status,
    ).toBe("withdrawn");
    expect(portal.seen.filter((j) => j.payload.tenantId === later.id)).toHaveLength(0);
  }, 60_000);

  it("answers portal_outdated while the portal doesn't log erased organisations (its migration 0378)", async () => {
    const due = await leaving(-1);
    const ops = await member(["operations"]);
    await sql`alter table erasure_replays rename to erasure_replays_hidden`;
    try {
      expect(
        (await ops.post(`/api/organisations/${due.id}/erase`, { ...PURPOSE, confirmName: due.name })).json().error,
      ).toBe("portal_outdated");
      expect((await ops.get("/api/organisations/erasures")).json().portalReady).toBe(false);
      expect((await ops.get("/api/privacy/erasures")).json().error).toBe("portal_outdated");
    } finally {
      await sql`alter table erasure_replays_hidden rename to erasure_replays`;
    }
    expect(portal.seen.filter((j) => j.kind === "erase_organisation" && j.payload.tenantId === due.id)).toHaveLength(0);
  });
});

describe("stuck deletions (portal ADR 0316, 0330)", () => {
  it("shows failing files by kind and replays by id, without keys, and sets them due again", async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const [entry] = await sql<
      { id: string }[]
    >`insert into erasure_log (id, kind, tenant_id, user_id) values (${randomUUID()}, 'membership', ${tenant}, ${user}) returning id`;
    const keys = [`avatars/${tenant}/${user}`, `lab-states/${randomUUID()}`, `assignments/${tenant}/${user}`];
    await sql`insert into erasure_file_cleanup (object_key, erasure_id, attempts, retry_at, last_tried_at, last_error)
      values (${keys[0]!}, ${entry!.id}, 6, now() + interval '1 hour', now() - interval '5 minutes', ${`refused ${keys[0]}`}),
             (${keys[1]!}, ${entry!.id}, 1, now() + interval '5 minutes', now(), 'timeout'),
             (${keys[2]!}, ${entry!.id}, 0, now(), null, null)`;
    const replay = randomUUID();
    await sql`insert into erasure_replays (erasure_id, kind, status, attempts, last_tried_at, next_try_at, error) values (${replay}, 'organisation', 'failed', 2, now(), now() + interval '10 minutes', 'lab_node')`;
    try {
      for (const roles of [["support"], ["operations"], ["auditor"], ["admin"]] as Role[][]) {
        expect((await (await member(roles)).get("/api/privacy/erasures")).statusCode, roles.join()).toBe(200);
      }
      expect((await (await member(["content"])).get("/api/privacy/erasures")).statusCode).toBe(403);
      const support = await member(["support"]);
      const res = await support.get("/api/privacy/erasures");
      for (const k of [tenant, user, "refused", "timeout"]) expect(res.body).not.toContain(k);
      const body = res.json();
      expect(body.files.failing).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: "avatars", attempts: 6, stuck: true, ticketed: false }),
          expect.objectContaining({ kind: "lab-states", attempts: 1, stuck: false }),
        ]),
      );
      expect(body.files.failing.some((f: { kind: string }) => f.kind === "assignments")).toBe(false);
      expect(body.files.queued).toBeGreaterThanOrEqual(3);
      expect(body.replays.find((r: { erasureId: string }) => r.erasureId === replay)).toMatchObject({
        kind: "organisation",
        status: "failed",
        attempts: 2,
        error: "lab_node",
        job: null,
      });

      // Retry now: operations and admins only, logged; only the next try moves.
      expect((await support.post("/api/privacy/erasures/retry", { what: "files" })).statusCode).toBe(403);
      const ops = await member(["operations"]);
      expect((await ops.post("/api/privacy/erasures/retry", { what: "files", kind: "avatars" })).json()).toEqual({
        count: 1,
      });
      const [avatar] = await sql<
        { due: boolean; attempts: number }[]
      >`select retry_at <= now() as due, attempts from erasure_file_cleanup where object_key = ${keys[0]!}`;
      expect(avatar).toEqual({ due: true, attempts: 6 });
      expect(
        (
          await sql<
            { due: boolean }[]
          >`select retry_at <= now() as due from erasure_file_cleanup where object_key = ${keys[1]!}`
        )[0]!.due,
      ).toBe(false);
      expect((await ops.post("/api/privacy/erasures/retry", { what: "replays" })).json().count).toBeGreaterThanOrEqual(
        1,
      );
      const [r] = await sql<
        { due: boolean; attempts: number; status: string }[]
      >`select next_try_at <= now() as due, attempts, status from erasure_replays where erasure_id = ${replay}`;
      expect(r).toEqual({ due: true, attempts: 2, status: "failed" });
      expect((await ops.post("/api/privacy/erasures/retry", { what: "everything" })).statusCode).toBe(400);
      expect((await auditOf(ops.id, "erasure_retry_requested")).map((a) => a.detail)).toEqual([
        { what: "files", kind: "avatars", count: 1 },
        expect.objectContaining({ what: "replays" }),
      ]);
    } finally {
      await sql`delete from erasure_file_cleanup where object_key in ${sql(keys)}`;
      await sql`delete from erasure_replays where erasure_id = ${replay}`;
    }
  }, 60_000);
});
