/**
 * Platform jobs (the portal's ADR 0262, its docs/platform-jobs.md): what needs the portal's own
 * mail, object store, Redis or a portal account. The console inserts a job into `platform_jobs`
 * (kind, payload, an optional blob, the operator's email), the portal's worker does it and writes
 * the outcome back. The console never updates or deletes a job, and never calls the portal's API.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AuthError, type Staff } from "./auth.js";
import type { Db, Sql } from "./db.js";
import { guard, watch } from "./guard.js";

/** The kinds of job the console asks the portal for. */
export type JobKind =
  | "sign_out"
  | "reset_two_factor"
  | "access_link"
  | "unlock"
  | "erase_person"
  | "ticket_answered"
  // Making a member an organisation's global administrator, on its instruction (portal ADR 0433).
  | "set_owner"
  | "material_picture_upload"
  | "material_from_link"
  | "lab_own_projects_delete"
  | "playthrough_start"
  // Moving running lab courses to their environment's newest version, for a security fix (ADR 0014).
  | "lab_courses_behind"
  | "lab_courses_move"
  // The security watch's findings of an organisation's own lab images, for its administrators (the portal's ADR 0528).
  | "lab_image_findings"
  // The extensions for the switch to the console.
  | "payout_run_release"
  | "remind_sellers"
  | "knowledge_provider_test"
  | "kit_order_cancel"
  // The platform's own files for the course factory's register (portal ADR 0404).
  | "kit_source_file"
  // The organisations' contracts in operation (portal ADR 0267).
  | "organisation_restriction_notice"
  // A single instance's one organisation, or any made by the platform team (portal ADR 0269).
  | "organisation_create"
  // A platform account's restriction (portal ADR 0297): the platform's decisions as its controller.
  | "person_restriction_exception"
  | "person_restriction_exception_end"
  | "person_restriction_lift"
  | "person_restriction_lift_cancel"
  // An organisation that left, once it is due (portal ADR 0315, 0330).
  | "erase_organisation"
  // Notices about content and statements of reasons (portal ADR 0332, DSA Art. 16 and 17).
  | "content_notice_enter"
  | "content_notice_decide"
  | "account_moderation"
  | "account_moderation_lift"
  // A new LTI signing key of the tool.
  | "lti_tool_key_rotate"
  // The platform's decisions on the community board (the portal's ADR 0450).
  | "community_report_resolve"
  | "community_post_remove"
  | "community_mute"
  | "community_unmute"
  // Organisations' sign-ups whose email didn't arrive (the portal's ADR 0453).
  | "organisation_signup_resend"
  | "organisation_signup_extend"
  | "organisation_signup_activate"
  | "organisation_signup_reject"
  // A failed video put back in the media queue (the portal does it; the console wrote its rows itself before).
  | "retry_video";
/** Where a job stands. */
export type JobStatus = "queued" | "running" | "done" | "failed";

/** The contract's limit for a job's bytes. */
export const MAX_BLOB = 5 * 1024 * 1024;

interface JobRow {
  id: string;
  kind: string;
  status: JobStatus;
  result: Record<string, unknown> | null;
  error: string | null;
  errorDetail: string | null;
  requestedBy: string;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

/** A job as the console's pages and tools see it; `code` is the console's own error code for `error`. */
export interface JobView {
  id: string;
  kind: string;
  status: JobStatus;
  result: Record<string, unknown> | null;
  error: string | null;
  code: string | null;
  detail: string | null;
  requestedBy: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

/**
 * The portal's error codes (the contract's, per kind and for all kinds) as the console's, with the
 * HTTP status a route answers with. Codes the console already has keep their name; a few get one
 * that can't be mistaken for the console's own (last_admin is the console's last admin there).
 */
const CODES: Record<string, [number, string]> = {
  not_found: [404, "not_found"],
  validation_failed: [400, "validation_failed"],
  no_account: [409, "no_portal_account"],
  erased: [409, "person_erased"],
  mail_failed: [502, "mail_failed"],
  already_erased: [409, "already_erased"],
  last_admin: [409, "last_organisation_admin"],
  wrong_queue: [409, "wrong_queue"],
  unsupported_image: [415, "unsupported_image"],
  lab_no_environment: [409, "lab_no_environment"],
  lab_no_milestones: [409, "lab_no_milestones"],
  lab_playthrough_running: [409, "lab_playthrough_running"],
  wrong_provider: [409, "wrong_provider"],
  payout_run_not_prepared: [409, "payout_run_not_prepared"],
  mollie_not_configured: [409, "mollie_not_configured"],
  mangopay_not_configured: [409, "mangopay_not_configured"],
  adyen_not_configured: [409, "adyen_not_configured"],
  viva_not_configured: [409, "viva_not_configured"],
  not_an_order: [409, "not_an_order"],
  kit_job_finished: [409, "kit_job_finished"],
  slug_taken: [409, "slug_taken"],
  single_instance_organisation_exists: [409, "single_instance_organisation_exists"],
  organisations_sign_up_themselves: [409, "organisations_sign_up_themselves"],
  // The person couldn't be told by email, so nothing was done (portal ADR 0297, 0305).
  notice_failed: [502, "notice_failed"],
  organisation_account: [409, "organisation_account"],
  not_restricted: [409, "not_restricted"],
  purpose_not_restricted: [409, "purpose_not_restricted"],
  exception_exists: [409, "exception_exists"],
  lift_announced: [409, "lift_announced"],
  // An organisation's erasure (portal ADR 0315): the portal's own checks, as the console's codes.
  not_scheduled: [409, "erasure_not_scheduled"],
  not_due: [409, "erasure_not_due"],
  not_told: [409, "erasure_not_told"],
  lab_node: [409, "organisation_lab_node"],
  still_referenced: [409, "still_referenced"],
  // Notices and measures (portal ADR 0332).
  decision_not_possible: [400, "decision_not_possible"],
  ground_required: [400, "ground_required"],
  item_gone: [409, "item_gone"],
  // A platform file for the course factory the portal didn't take (its kits/files.ts, ADR 0404).
  too_large: [413, "too_large"],
  file_type_unsupported: [415, "file_type_unsupported"],
  file_refused: [422, "file_refused"],
  malware_found: [422, "malware_found"],
  scanner_unavailable: [503, "scanner_unavailable"],
  // The platform's decisions on the community board (portal ADR 0450).
  reason_required: [400, "reason_required"],
  report_resolved: [409, "report_resolved"],
  post_deleted: [409, "post_deleted"],
  not_platform_area: [409, "not_platform_area"],
  community_mute_team: [409, "community_mute_team"],
  not_muted: [409, "not_muted"],
  not_lifted: [409, "not_lifted"],
  instruction_invalid: [400, "instruction_invalid"],
  // A sign-up the portal can't act on (its ADR 0453).
  signup_gone: [409, "signup_gone"],
  signup_expired: [409, "signup_expired"],
  signup_in_progress: [409, "signup_in_progress"],
  signup_stuck: [409, "signup_stuck"],
  unknown_kind: [501, "portal_too_old"],
  interrupted: [503, "job_interrupted"],
  internal: [502, "job_internal"],
};
/** A code this console doesn't know yet (the portal only adds them). */
const UNKNOWN: [number, string] = [502, "job_failed"];
/** The console's error code for a job's error, or null. */
export const codeOf = (error: string | null) => (error === null ? null : (CODES[error] ?? UNKNOWN)[1]);

const iso = (d: Date | null) => d?.toISOString() ?? null;
/** A job row as the routes show it. */
export const jobView = (r: JobRow): JobView => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  result: r.result,
  error: r.error,
  code: codeOf(r.error),
  detail: r.errorDetail,
  requestedBy: r.requestedBy,
  createdAt: r.createdAt.toISOString(),
  startedAt: iso(r.startedAt),
  finishedAt: iso(r.finishedAt),
});

const COLUMNS = (sql: Sql) =>
  sql`id, kind, status, result, error, error_detail, requested_by, created_at, started_at, finished_at`;

/** Asks the portal for a job; the id to follow it by. `requested_by` is the operator's email. */
export async function ask(
  sql: Sql,
  kind: JobKind,
  payload: Record<string, unknown>,
  staff: Staff,
  blob?: Buffer,
): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into platform_jobs (kind, payload, requested_by, blob)
    values (${kind}, ${sql.json(payload as never)}, ${staff.email}, ${blob ?? null}) returning id`;
  return row!.id;
}

/**
 * A job of this kind about this thing (a payload field) that is still queued or running, or one
 * finished as these statuses: so money moves and mails go out once. Its id, or null.
 */
export async function openJob(
  sql: Sql,
  kind: JobKind,
  field: string,
  value: string,
  statuses: readonly JobStatus[] = ["queued", "running"],
): Promise<string | null> {
  const [row] = await sql<{ id: string }[]>`
    select id from platform_jobs where kind = ${kind} and payload->>${field} = ${value} and status = any(${statuses as string[]}::text[])
    order by created_at desc limit 1`;
  return row?.id ?? null;
}

/**
 * What askOnce asks about: the payload's field and its value (the thing), who asks, the error when a job about
 * it is open, and which statuses count as open (see openJob).
 */
export interface AskOnce {
  field: string;
  value: string;
  staff: Staff;
  busy: AuthError;
  statuses?: readonly JobStatus[];
}

/**
 * Asks for a job only when no job of the kind about the same thing is open (see openJob): the check
 * and the insert run under one lock per thing, so two operators clicking at once ask once.
 */
export async function askOnce(sql: Sql, kind: JobKind, once: AskOnce): Promise<string> {
  const { field, value, staff, busy, statuses } = once;
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`${kind}:${value}`}))`;
    if (await openJob(tx as unknown as Sql, kind, field, value, statuses)) throw busy;
    return ask(tx as unknown as Sql, kind, { [field]: value }, staff);
  }) as Promise<string>;
}

/** A job as it is now, or null. */
export async function outcome(sql: Sql, id: string): Promise<JobView | null> {
  const [row] = await sql<JobRow[]>`select ${COLUMNS(sql)} from platform_jobs where id = ${id}`;
  return row ? jobView(row) : null;
}

/** A job still on its way when the wait ended: the page follows it with GET /api/jobs/:id. */
export interface Pending {
  id: string;
  status: "queued" | "running";
}
/** A job the portal finished, done or failed. */
export type Finished = JobView & { status: "done" | "failed" };
/** Whether the portal finished the job, done or failed. */
export const finished = (j: JobView | Pending): j is Finished => j.status === "done" || j.status === "failed";

/**
 * One LISTEN on `platform_jobs_done` per connection pool, shared by every wait: the portal notifies
 * when a job finishes. If listening fails, waits fall back to reading the row every half second.
 */
class Waiter {
  private readonly waiting = new Map<string, Set<() => void>>();
  private listening: Promise<unknown> | null = null;
  constructor(private readonly sql: Sql) {}

  private listen() {
    this.listening ??= this.sql
      .listen("platform_jobs_done", (id) => this.waiting.get(id)?.forEach((wake) => wake()))
      .catch(() => {
        this.listening = null;
      });
    return this.listening;
  }

  async wait(id: string, timeoutMs: number): Promise<JobView | Pending> {
    const deadline = Date.now() + timeoutMs;
    let wake = () => {};
    const wakers = this.waiting.get(id) ?? new Set();
    this.waiting.set(id, wakers);
    const waker = () => wake();
    wakers.add(waker);
    try {
      // Listening first, then reading: a job that finishes in between still wakes us or is read.
      await Promise.race([this.listen(), sleep(1000)]);
      for (;;) {
        const job = await outcome(this.sql, id);
        if (!job) throw new AuthError(404, "not_found", "no such job");
        if (finished(job)) return job;
        const left = deadline - Date.now();
        if (left <= 0) return { id, status: job.status as Pending["status"] };
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, Math.min(500, left));
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
    } finally {
      wakers.delete(waker);
      if (!wakers.size) this.waiting.delete(id);
    }
  }
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const waiters = new WeakMap<Sql, Waiter>();

/** Waits for a job to finish, at most `timeoutMs`. */
export function wait(sql: Sql, id: string, timeoutMs: number): Promise<JobView | Pending> {
  let w = waiters.get(sql);
  if (!w) waiters.set(sql, (w = new Waiter(sql)));
  return w.wait(id, timeoutMs);
}

/** A file the job carries, and how long askAndWait waits (10 seconds unless given). */
export interface AskAndWaitOptions {
  blob?: Buffer;
  timeoutMs?: number;
}

/** Asks and waits: the finished job (done or failed), or where it stands when the time ran out. */
export async function askAndWait(
  sql: Sql,
  kind: JobKind,
  payload: Record<string, unknown>,
  staff: Staff,
  options: AskAndWaitOptions = {},
): Promise<JobView | Pending> {
  const { blob, timeoutMs = 10_000 } = options;
  return wait(sql, await ask(sql, kind, payload, staff, blob), timeoutMs);
}

/**
 * A route's answer for a job: a done job as `{ job }`, a failed one as the console's error (its
 * code, the portal's sentence, the job beside it), one still on its way as 202 `{ job }`.
 */
export function answer(job: JobView | Pending): { status: 200 | 202; body: { job: JobView | Pending } } {
  if (!finished(job)) return { status: 202, body: { job } };
  if (job.status === "failed") {
    const [status, code] = CODES[job.error!] ?? UNKNOWN;
    throw new AuthError(status, code, job.detail ?? "the portal could not do this job", { job });
  }
  return { status: 200, body: { job } };
}

/** How long routes wait before answering 202 (the page then follows the job). */
export const WAIT_MS = 10_000;
/** Reading a shop's page can take about 20 seconds (the contract). */
export const LINK_WAIT_MS = 25_000;

/**
 * Following jobs: those who ask read the jobs they asked for; admins and auditors every job. The
 * newest jobs are for the watching team (the log page).
 */
export function jobRoutes(app: FastifyInstance, db: Db) {
  const sql = db.core;
  app.get<{ Params: { id: string } }>("/api/jobs/:id", { preHandler: guard("jobs") }, async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const job = await outcome(sql, id);
    const all = req.staff!.roles.some((r) => r === "admin" || r === "auditor");
    if (!job || (!all && job.requestedBy !== req.staff!.email)) throw new AuthError(404, "not_found", "no such job");
    return { job };
  });

  // The newest jobs: admins and auditors see everyone's, the other watchers only those they asked for,
  // as for one job above (a job's result can name an account or a run).
  app.get("/api/jobs", { preHandler: watch }, async (req) => {
    const all = req.staff!.roles.some((r) => r === "admin" || r === "auditor");
    return {
      jobs: (
        await sql<JobRow[]>`select ${COLUMNS(sql)} from platform_jobs
        where ${all ? sql`true` : sql`requested_by = ${req.staff!.email}`} order by created_at desc limit 30`
      ).map(jobView),
    };
  });
}
