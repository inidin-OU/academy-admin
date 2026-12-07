/*
 * Erasures the platform's team carries out or watches (the portal's ADR 0315, 0316, 0330).
 *
 * Organisations that left: the portal schedules each one's erasure (`organisation_erasures`) after
 * its time to retrieve its data, mails its global administrators twice and files a preparation ticket seven days before it is
 * due. Here the team sees the schedule and erases a due organisation with the platform job
 * `erase_organisation`: admins and operations only, with a purpose and ticket (privacy.ts) and the
 * organisation's name typed in. The job's result (counts, the accounting archive) shows on the job's page.
 *
 * Earlier, on the controller's instruction (the portal's ADR 0374, 0439):
 * four eyes. One person enters it, with the reference of the verified instruction, an open
 * ticket of the category data_request of that organisation in the platform's queue, the purpose
 * data_request, the name typed in and a fresh second step; it waits (admin.erasure_instructions). A
 * second person, never the first, confirms it the same way; only then is the job asked. Either may
 * withdraw it while it waits; it runs out after INSTRUCTION_DAYS. None of it is a tool
 * (mcp-tools.ts, NOT_HERE.erasureInstructions): a ticket's text could steer an agent.
 *
 * Stuck deletions: files of erased people the store keeps refusing (`erasure_file_cleanup`) and
 * erasures a restored backup undid that the portal couldn't run again yet (`erasure_replays`). Ids,
 * counts and codes only: a file shows the kind of its key, never the key. "Retry now" only sets them
 * due again; the portal's maintenance work runs them within ten minutes.
 *
 * The parts are in erasures/: the forms and shared limits (forms.ts) and what the routes read (queries.ts).
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { answer, ask, openJob, wait, WAIT_MS } from "./platform-jobs.js";
import { accessOf, ticketOf } from "./privacy.js";
import {
  ConfirmInstruction,
  EnterInstruction,
  EraseOrganisation,
  INSTRUCTION_DAYS,
  RetryStuck,
  WithdrawInstruction,
} from "./erasures/forms.js";
import {
  expiresOf,
  instructionTicket,
  LOGS_ORGANISATIONS,
  logsOrganisations,
  outdated,
  schedule,
  type ScheduleRow,
  stateOf,
  stuck,
  waitingInstructions,
} from "./erasures/queries.js";

export {
  ConfirmInstruction,
  EnterInstruction,
  EraseOrganisation,
  FILE_KINDS,
  INSTRUCTION_DAYS,
  RetryStuck,
  STUCK_AFTER,
  WithdrawInstruction,
} from "./erasures/forms.js";

/** What the erasure routes share: the databases, the log, the id form and the portal's check, built once. */
interface ErasureContext {
  sql: Sql;
  admin: Sql;
  auth: Auth;
  Id: z.ZodObject<{ id: z.ZodUUID }>;
  ready: () => Promise<void>;
}

/** The routes of Organisations → Erasures and Privacy → Erasures: schedule, erasing, instructions, stuck deletions. */
export function erasureRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const admin = db.admin;
  const auth = new Auth(db.admin, config);
  const Id = z.object({ id: z.uuid() });
  const ready = async () => {
    if (!(await logsOrganisations(sql))) {
      throw new AuthError(
        409,
        "portal_outdated",
        `update the portal first: it logs erased organisations, so a restored backup can't bring one back (its migration ${LOGS_ORGANISATIONS})`,
      );
    }
  };
  const ctx: ErasureContext = { sql, admin, auth, Id, ready };
  registerErasing(app, ctx);
  registerEntering(app, ctx);
  registerConfirming(app, ctx);
  registerWithdrawingAndStuck(app, ctx);
}

/** The schedule and erasing a due organisation. */
function registerErasing(app: FastifyInstance, ctx: ErasureContext) {
  const { sql, admin, auth, Id, ready } = ctx;
  /** Organisations that left, with when and why each is erased, where it stands and its latest job; instructions waiting. */
  app.get("/api/organisations/erasures", { preHandler: guard("organisations.erase", "read") }, async (req) =>
    schedule(sql, admin, req.staff!.id),
  );

  /**
   * Erases a due organisation: the platform job `erase_organisation`, which the portal refuses before
   * the day, without both notices or with an own lab node. The name typed in confirms it.
   */
  app.post<{ Params: { id: string } }>(
    "/api/organisations/:id/erase",
    { preHandler: guard("organisations.erase", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      // Earlier, on an instruction, is its own way with a second person (below): never through this route.
      if (req.body && typeof req.body === "object" && "controllerInstruction" in req.body) {
        throw new AuthError(
          400,
          "erasure_instruction_four_eyes",
          "an erasure on the controller's instruction is entered, then confirmed by a second person: Organisations → Erasures",
        );
      }
      const access = await accessOf(sql, req.body);
      const body = EraseOrganisation.parse(req.body);
      await ready();
      const [row] = await sql<ScheduleRow[]>`
      select e.tenant_id, t.name, t.slug, e.basis, e.export_ends_at, e.erase_at, e.first_notice_at, e.last_notice_at, e.due_ticket_at,
        exists (select 1 from lab_nodes n where n.tenant_id = e.tenant_id) as lab_node
      from organisation_erasures e join tenants t on t.id = e.tenant_id where e.tenant_id = ${id}`;
      if (!row)
        throw new AuthError(
          404,
          "erasure_not_scheduled",
          "this organisation isn't scheduled for erasure: it hasn't left, or its time to retrieve its data isn't over",
        );
      const state = stateOf(row);
      if (state === "scheduled")
        throw new AuthError(409, "erasure_not_due", `the erasure is due at ${row.eraseAt.toISOString()}`);
      if (state === "notices_missing")
        throw new AuthError(
          409,
          "erasure_not_told",
          "the organisation's global administrators haven't had both notices yet",
        );
      if (state === "lab_node")
        throw new AuthError(409, "organisation_lab_node", "the organisation runs an own lab node: remove it first");
      if (body.confirmName !== row.name.trim())
        throw new AuthError(
          400,
          "organisation_name_mismatch",
          "type the organisation's name exactly as shown to confirm",
        );
      const jobId = (await sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtext(${`erase_organisation:${id}`}))`;
        if (await openJob(tx as unknown as Sql, "erase_organisation", "tenantId", id))
          throw new AuthError(409, "erasure_running", "this organisation's erasure is under way already");
        return ask(tx as unknown as Sql, "erase_organisation", { tenantId: id, ...ticketOf(access) }, req.staff!);
      })) as string;
      await auth.audit(
        req.staff!.id,
        "organisation_erasure_requested",
        {
          tenantId: id,
          organisation: row.name,
          basis: row.basis,
          eraseAt: row.eraseAt.toISOString(),
          job: jobId,
          access,
        },
        req.ip,
      );
      const out = answer(await wait(sql, jobId, WAIT_MS));
      return reply.code(out.status).send(out.body);
    },
  );
}

/** The first person enters an erasure on the controller's instruction. */
function registerEntering(app: FastifyInstance, ctx: ErasureContext) {
  const { sql, admin, auth, Id, ready } = ctx;

  /**
   * The first person enters an erasure on the controller's instruction (ADR 0374, 0439): a fresh second
   * step, the purpose data_request with its open data_request ticket of this organisation, the
   * instruction's reference, the name typed in. It waits for a second person; nothing is erased yet.
   */
  app.post<{ Params: { id: string } }>(
    "/api/organisations/:id/erasure-instructions",
    { preHandler: guard("organisations.erase", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      await auth.requireFresh(req.sessionToken);
      const access = await accessOf(sql, req.body);
      const body = EnterInstruction.parse(req.body);
      await ready();
      if (access.purpose !== "data_request" || !access.ticket)
        throw new AuthError(
          400,
          "erasure_instruction_required",
          "an earlier erasure requires a verified controller instruction, data_request purpose and its platform ticket",
        );
      const [row] = await sql<
        { name: string }[]
      >`select t.name from organisation_erasures e join tenants t on t.id = e.tenant_id where e.tenant_id = ${id}`;
      if (!row)
        throw new AuthError(
          404,
          "erasure_not_scheduled",
          "this organisation isn't scheduled for erasure: it hasn't left, or its time to retrieve its data isn't over",
        );
      if (body.confirmName !== row.name.trim())
        throw new AuthError(
          400,
          "organisation_name_mismatch",
          "type the organisation's name exactly as shown to confirm",
        );
      await instructionTicket(sql, id, access.ticket);
      if (await openJob(sql, "erase_organisation", "tenantId", id))
        throw new AuthError(409, "erasure_running", "this organisation's erasure is under way already");
      // One that ran out no longer holds the place of a new one.
      await admin`update admin.erasure_instructions set status = 'withdrawn', decided_at = now(), note = ${`ran out after ${INSTRUCTION_DAYS} days`}
      where tenant_id = ${id} and status = 'pending' and requested_at <= now() - make_interval(days => ${INSTRUCTION_DAYS})`;
      const [entered] = await admin<{ id: string }[]>`
      insert into admin.erasure_instructions (tenant_id, organisation, ticket, reference, access, requested_by)
      values (${id}, ${row.name}, ${access.ticket}, ${body.reference}, ${admin.json(access as never)}, ${req.staff!.id})
      on conflict (tenant_id) where status = 'pending' do nothing returning id`;
      if (!entered)
        throw new AuthError(
          409,
          "erasure_instruction_pending",
          "an instruction for this organisation waits for a second person already",
        );
      await auth.audit(
        req.staff!.id,
        "organisation_erasure_instruction_entered",
        {
          tenantId: id,
          organisation: row.name,
          instruction: entered.id,
          ticket: access.ticket,
          reference: body.reference,
          access,
        },
        req.ip,
      );
      const [view] = (await waitingInstructions(admin, req.staff!.id)).filter((i) => i.id === entered.id);
      return reply.code(201).send({ instruction: view });
    },
  );
}

/** The second person confirms an instruction; only then is the job asked. */
function registerConfirming(app: FastifyInstance, ctx: ErasureContext) {
  const { sql, admin, auth, Id, ready } = ctx;

  /**
   * The second person confirms it, never the first: a fresh second step, their own purpose data_request
   * with the same ticket (still open), the name typed again. Only now is the job asked.
   */
  app.post<{ Params: { id: string } }>(
    "/api/organisations/erasure-instructions/:id/confirm",
    { preHandler: guard("organisations.erase", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      await auth.requireFresh(req.sessionToken);
      const access = await accessOf(sql, req.body);
      const body = ConfirmInstruction.parse(req.body);
      await ready();
      const i = await pendingInstruction(admin, id, req);
      const ticket = Number(i.ticket);
      if (access.purpose !== "data_request" || access.ticket !== ticket)
        throw new AuthError(
          400,
          "erasure_instruction_required",
          "confirm with the purpose data_request and the instruction's ticket",
        );
      const [tenant] = await sql<{ name: string }[]>`select name from tenants where id = ${i.tenantId}`;
      if (!tenant) throw new AuthError(404, "not_found", "no such organisation");
      if (body.confirmName !== tenant.name.trim())
        throw new AuthError(
          400,
          "organisation_name_mismatch",
          "type the organisation's name exactly as shown to confirm",
        );
      await instructionTicket(sql, i.tenantId, ticket);
      // Taken by this person first, so two can't confirm it at once; given back if no job could be asked.
      const [taken] =
        await admin`update admin.erasure_instructions set status = 'confirmed', decided_by = ${req.staff!.id}, decided_at = now()
      where id = ${id} and status = 'pending' and requested_by is distinct from ${req.staff!.id} returning id`;
      if (!taken)
        throw new AuthError(409, "erasure_instruction_decided", "this instruction was confirmed or withdrawn already");
      const controllerInstruction = { confirmed: true as const, reference: i.reference };
      let jobId: string;
      try {
        jobId = (await sql.begin(async (tx) => {
          await tx`select pg_advisory_xact_lock(hashtext(${`erase_organisation:${i.tenantId}`}))`;
          if (await openJob(tx as unknown as Sql, "erase_organisation", "tenantId", i.tenantId))
            throw new AuthError(409, "erasure_running", "this organisation's erasure is under way already");
          return ask(
            tx as unknown as Sql,
            "erase_organisation",
            { tenantId: i.tenantId, ticket, controllerInstruction },
            req.staff!,
          );
        })) as string;
      } catch (err) {
        await admin`update admin.erasure_instructions set status = 'pending', decided_by = null, decided_at = null where id = ${id} and status = 'confirmed' and job_id is null`;
        throw err;
      }
      await admin`update admin.erasure_instructions set job_id = ${jobId} where id = ${id}`;
      await auth.audit(
        req.staff!.id,
        "organisation_erasure_requested",
        {
          tenantId: i.tenantId,
          organisation: tenant.name,
          basis: "controller_instruction",
          instruction: {
            id,
            ticket,
            reference: i.reference,
            enteredBy: i.requestedBy,
            enteredAt: i.requestedAt.toISOString(),
          },
          job: jobId,
          access,
        },
        req.ip,
      );
      const out = answer(await wait(sql, jobId, WAIT_MS));
      return reply.code(out.status).send(out.body);
    },
  );
}

/** Withdrawing an instruction, and the stuck deletions with their retry. */
function registerWithdrawingAndStuck(app: FastifyInstance, ctx: ErasureContext) {
  const { sql, admin, auth, Id } = ctx;

  /** Withdraws an instruction while it waits, by either person, with why. Nothing is erased. */
  app.post<{ Params: { id: string } }>(
    "/api/organisations/erasure-instructions/:id/withdraw",
    { preHandler: guard("organisations.erase", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const body = WithdrawInstruction.parse(req.body ?? {});
      const [done] = await admin<{ tenantId: string; organisation: string }[]>`
      update admin.erasure_instructions set status = 'withdrawn', decided_by = ${req.staff!.id}, decided_at = now(), note = ${body.note}
      where id = ${id} and status = 'pending' returning tenant_id, organisation`;
      if (!done)
        throw new AuthError(409, "erasure_instruction_decided", "this instruction was confirmed or withdrawn already");
      await auth.audit(
        req.staff!.id,
        "organisation_erasure_instruction_withdrawn",
        { tenantId: done.tenantId, organisation: done.organisation, instruction: id, note: body.note },
        req.ip,
      );
      return { withdrawn: true };
    },
  );

  /** Files of erased people the store refused, and erasures a restore undid that wait to run again: ids, counts and codes. */
  app.get("/api/privacy/erasures", { preHandler: guard("privacyErasures", "read") }, async () => stuck(sql));

  /** Sets them due again ("Retry now"): the portal tries them within ten minutes. Nothing else changes. */
  app.post("/api/privacy/erasures/retry", { preHandler: guard("privacyErasures", "write") }, async (req) => {
    const body = RetryStuck.parse(req.body ?? {});
    const rows =
      body.what === "files"
        ? await sql`update erasure_file_cleanup set retry_at = now()
          where attempts > 0 and retry_at > now() ${body.kind ? sql`and split_part(object_key, '/', 1) = ${body.kind}` : sql``}`.catch(
            outdated(LOGS_ORGANISATIONS),
          )
        : await sql`update erasure_replays set next_try_at = now() where status in ('pending', 'failed') and next_try_at > now()`.catch(
            outdated(LOGS_ORGANISATIONS),
          );
    await auth.audit(
      req.staff!.id,
      "erasure_retry_requested",
      { what: body.what, ...(body.kind ? { kind: body.kind } : {}), count: rows.count },
      req.ip,
    );
    return { count: rows.count };
  });
}

/** An instruction as the confirming person reads it. */
interface PendingInstruction {
  tenantId: string;
  organisation: string;
  ticket: string;
  reference: string;
  requestedBy: string | null;
  requestedAt: Date;
  status: string;
}

/**
 * The instruction a second person confirms: it exists, still waits, hasn't run out and wasn't entered by the
 * one confirming it. Refuses otherwise, in this order.
 */
async function pendingInstruction(admin: Sql, id: string, req: FastifyRequest): Promise<PendingInstruction> {
  const [i] = await admin<PendingInstruction[]>`
      select tenant_id, organisation, ticket::text as ticket, reference, requested_by, requested_at, status from admin.erasure_instructions where id = ${id}`;
  if (!i) throw new AuthError(404, "not_found", "no such instruction");
  if (i.status !== "pending")
    throw new AuthError(409, "erasure_instruction_decided", "this instruction was confirmed or withdrawn already");
  if (expiresOf(i).getTime() <= Date.now())
    throw new AuthError(
      409,
      "erasure_instruction_expired",
      `the instruction waited more than ${INSTRUCTION_DAYS} days: enter it again`,
    );
  if (i.requestedBy === req.staff!.id)
    throw new AuthError(
      403,
      "erasure_instruction_same_person",
      "a second person confirms it: not the one who entered it",
    );
  return i;
}
