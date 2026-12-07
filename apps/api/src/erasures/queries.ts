/**
 * What the erasure routes read: the schedule of organisations that left, the instructions waiting for a
 * second person, the stuck deletions, and the checks on an instruction's ticket. Kept apart from the routes.
 */
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import { jobView } from "../platform-jobs.js";
import { FILE_KINDS, INSTRUCTION_DAYS, STUCK_AFTER } from "./forms.js";

/** Refuses with "update the portal first" when the portal lacks the given migration's table or column. */
export const outdated =
  (migration: string) =>
  (err: unknown): never => {
    const code = (err as { code?: string }).code;
    if (code === "42P01" || code === "42703")
      throw new AuthError(
        409,
        "portal_outdated",
        `update the portal first: it keeps this (its migration ${migration})`,
      );
    throw err;
  };

/** The portal's migration that logs erased organisations, so a restored backup can't bring one back for good. */
export const LOGS_ORGANISATIONS = "0378";
/** Whether the portal logs erased organisations already (its table erasure_replays exists). */
export const logsOrganisations = async (sql: Sql) => {
  const [r] = await sql<{ ok: boolean }[]>`select to_regclass('public.erasure_replays') is not null as ok`;
  return !!r?.ok;
};

/** A ticket in one of these is still open: it can carry an instruction. */
const OPEN_TICKET = ["new", "open", "waiting"];

/** An organisation scheduled for erasure, as organisation_erasures and its tenant hold it. */
export interface ScheduleRow {
  tenantId: string;
  name: string;
  slug: string;
  basis: "switch" | "termination";
  exportEndsAt: Date;
  eraseAt: Date;
  firstNoticeAt: Date | null;
  lastNoticeAt: Date | null;
  dueTicketAt: Date | null;
  labNode: boolean;
}

const iso = (d: Date | null) => d?.toISOString() ?? null;

interface InstructionRow {
  id: string;
  tenantId: string;
  organisation: string;
  ticket: string;
  reference: string;
  requestedBy: string | null;
  requestedAt: Date;
  requestedByName: string | null;
  requestedByEmail: string | null;
  status: "pending" | "confirmed" | "withdrawn";
}
const DAY = 86_400_000;
/** When an instruction runs out: INSTRUCTION_DAYS after it was entered. */
export const expiresOf = (r: { requestedAt: Date }) => new Date(r.requestedAt.getTime() + INSTRUCTION_DAYS * DAY);

/** The instructions waiting for a second person, and whether the one looking entered it (and so can't confirm it). */
export async function waitingInstructions(admin: Sql, staffId: string) {
  const rows = await admin<InstructionRow[]>`
    select i.id, i.tenant_id, i.organisation, i.ticket::text as ticket, i.reference, i.requested_by, i.requested_at, i.status,
      s.name as requested_by_name, s.email as requested_by_email
    from admin.erasure_instructions i left join admin.staff s on s.id = i.requested_by
    where i.status = 'pending' order by i.requested_at`;
  const now = Date.now();
  return rows.map((r) => ({
    id: r.id,
    tenantId: r.tenantId,
    organisation: r.organisation,
    ticket: Number(r.ticket),
    reference: r.reference,
    requestedAt: r.requestedAt.toISOString(),
    expiresAt: expiresOf(r).toISOString(),
    expired: expiresOf(r).getTime() <= now,
    requestedBy: r.requestedByEmail ? { name: r.requestedByName, email: r.requestedByEmail } : null,
    mine: r.requestedBy === staffId,
  }));
}

/**
 * The ticket an instruction rests on (the portal's ADR 0439): this organisation's, in the platform's
 * queue, of the category data_request, and still open. Checked when it is entered and when it is confirmed.
 */
export async function instructionTicket(sql: Sql, tenantId: string, ticket: number) {
  const [t] = await sql<{ category: string; status: string }[]>`
    select category, status from support_tickets where number = ${ticket} and queue = 'platform' and tenant_id = ${tenantId}`;
  if (!t)
    throw new AuthError(400, "erasure_instruction_ticket", "the instruction ticket must belong to this organisation");
  if (t.category !== "data_request")
    throw new AuthError(
      400,
      "erasure_instruction_category",
      "the instruction must be in a ticket of the category data_request (a request or instruction about data)",
    );
  if (!OPEN_TICKET.includes(t.status))
    throw new AuthError(
      409,
      "erasure_instruction_ticket_closed",
      "the instruction's ticket is resolved or closed: open it again first",
    );
}

/** Where an organisation's erasure stands: not yet, notices still missing, an own lab node in the way, or due. */
export const stateOf = (r: ScheduleRow, now = new Date()) =>
  r.eraseAt > now
    ? "scheduled"
    : !r.firstNoticeAt || !r.lastNoticeAt
      ? "notices_missing"
      : r.labNode
        ? "lab_node"
        : "due";

/** The schedule page: organisations that left with their state and latest job, the ones erased lately, instructions. */
export async function schedule(sql: Sql, admin: Sql, staffId: string) {
  const rows = await sql<ScheduleRow[]>`
    select e.tenant_id, t.name, t.slug, e.basis, e.export_ends_at, e.erase_at, e.first_notice_at, e.last_notice_at, e.due_ticket_at,
      exists (select 1 from lab_nodes n where n.tenant_id = e.tenant_id) as lab_node
    from organisation_erasures e join tenants t on t.id = e.tenant_id order by e.erase_at, t.name`.catch(
    outdated("0366"),
  );
  type Row = Parameters<typeof jobView>[0] & { tenant: string | null };
  const jobs = await sql<Row[]>`
    select id, kind, status, result, error, error_detail, requested_by, created_at, started_at, finished_at, payload->>'tenantId' as tenant
    from platform_jobs where kind = 'erase_organisation' order by created_at desc limit 200`;
  const latest = new Map<string, ReturnType<typeof jobView>>();
  for (const j of jobs) if (j.tenant && !latest.has(j.tenant)) latest.set(j.tenant, jobView(j));
  return {
    // Erasing needs the portal that logs erased organisations (ADR 0330).
    portalReady: await logsOrganisations(sql),
    organisations: rows.map((r) => ({
      tenantId: r.tenantId,
      name: r.name,
      slug: r.slug,
      basis: r.basis,
      exportEndedAt: r.exportEndsAt.toISOString(),
      eraseAt: r.eraseAt.toISOString(),
      firstNoticeAt: iso(r.firstNoticeAt),
      lastNoticeAt: iso(r.lastNoticeAt),
      dueTicketAt: iso(r.dueTicketAt),
      state: stateOf(r),
      job: latest.get(r.tenantId) ?? null,
    })),
    // The organisations erased lately: the jobs that did it, with their counts.
    erased: jobs
      .map(jobView)
      .filter((j) => j.status === "done")
      .slice(0, 20),
    // Erasures on instruction waiting for a second person.
    instructions: await waitingInstructions(admin, staffId),
    instructionDays: INSTRUCTION_DAYS,
  };
}

/** The stuck deletions: files the store keeps refusing and erasures a restore undid, by ids, counts and codes. */
export async function stuck(sql: Sql) {
  const files = await sql<
    { kind: string; attempts: number; queuedAt: Date; lastTriedAt: Date | null; retryAt: Date; ticketed: boolean }[]
  >`
    select split_part(object_key, '/', 1) as kind, attempts, queued_at, last_tried_at, retry_at, ticket_id is not null as ticketed
    from erasure_file_cleanup where attempts > 0 order by queued_at limit 500`.catch(outdated(LOGS_ORGANISATIONS));
  const [waiting] = await sql<{ n: number }[]>`select count(*)::int as n from erasure_file_cleanup`;
  const replays = await sql<
    {
      erasureId: string;
      kind: string;
      status: string;
      attempts: number;
      firstTriedAt: Date;
      lastTriedAt: Date | null;
      nextTryAt: Date;
      error: string | null;
      jobId: string | null;
      jobStatus: string | null;
      ticketed: boolean;
    }[]
  >`
    select r.erasure_id, r.kind, r.status, r.attempts, r.first_tried_at, r.last_tried_at, r.next_try_at, r.error, r.job_id, j.status as job_status, r.ticket_id is not null as ticketed
    from erasure_replays r left join platform_jobs j on j.id = r.job_id order by r.first_tried_at`.catch(
    outdated(LOGS_ORGANISATIONS),
  );
  const known = (k: string) => ((FILE_KINDS as readonly string[]).includes(k) ? k : "other");
  return {
    stuckAfter: STUCK_AFTER,
    files: {
      queued: waiting?.n ?? 0,
      failing: files.map((f) => ({
        kind: known(f.kind),
        attempts: f.attempts,
        firstTriedAt: f.queuedAt.toISOString(),
        lastTriedAt: iso(f.lastTriedAt),
        nextTryAt: f.retryAt.toISOString(),
        stuck: f.attempts >= STUCK_AFTER,
        ticketed: f.ticketed,
      })),
    },
    replays: replays.map((r) => ({
      erasureId: r.erasureId,
      kind: r.kind,
      status: r.status,
      attempts: r.attempts,
      firstTriedAt: r.firstTriedAt.toISOString(),
      lastTriedAt: iso(r.lastTriedAt),
      nextTryAt: r.nextTryAt.toISOString(),
      error: r.error,
      job: r.jobId ? { id: r.jobId, status: r.jobStatus } : null,
      ticketed: r.ticketed,
    })),
  };
}
