/** The factory's jobs: rows for the portal's worker, queued, approved, sent back, resumed, retried or cancelled as the portal does it. */
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import type { KitJobKind, KitJobStatus, KitLevel } from "../kits-catalog.js";
import { invalid, iso, notFound } from "./common.js";
import { topicView } from "./topic-view.js";
import { topicOf } from "./topics.js";

const MAX_ATTEMPTS = 3;
/** Due this long without a worker taking it: the job hangs (the worker polls every few seconds). */
const STUCK_AFTER = "5 minutes";
/** The order of a design's steps; a person can start one again from any step it reached. */
const PLAN_ORDER = ["understand", "objectives", "structure", "didactics", "critique", "revise", "apply", "finish"];

interface JobViewRow {
  id: string;
  topicId: string;
  blockKey: string | null;
  projectKey: string | null;
  versionId: string | null;
  kind: KitJobKind;
  status: KitJobStatus;
  stage: string | null;
  stepwise: boolean;
  waitReason: "cost" | "step" | null;
  output: { stage: string; returnTo: string; data: unknown } | null;
  costEur: string;
  costCapEur: string;
  attempts: number;
  models: Record<string, unknown>;
  log: { at: string; stage: string; note: string }[];
  checks: ({ hash?: string; key: string } & Record<string, unknown>)[] | null;
  checkLog: Record<string, unknown[]> | null;
  brief: Record<string, unknown> | null;
  notes: string | null;
  error: string | null;
  createdAt: Date;
  finishedAt: Date | null;
  runAfter: Date;
  updatedAt: Date;
  locked: boolean;
  stuck: boolean;
  topicTitle: string;
}

const jobView = (j: JobViewRow) => ({
  id: j.id,
  topicId: j.topicId,
  topicTitle: j.topicTitle,
  blockKey: j.blockKey,
  projectKey: j.projectKey,
  versionId: j.versionId,
  kind: j.kind,
  status: j.status,
  stepwise: j.stepwise,
  waitReason: j.status === "waiting" ? j.waitReason : null,
  output: j.status === "waiting" && j.waitReason === "step" ? j.output : null,
  stage: j.stage,
  error: j.error,
  attempts: j.attempts,
  maxAttempts: MAX_ATTEMPTS,
  retryAt: (j.status === "running" || j.status === "queued") && j.error && !j.locked ? j.runAfter.toISOString() : null,
  stuck: j.stuck,
  working: j.locked,
  updatedAt: j.updatedAt.toISOString(),
  costEur: Number(j.costEur),
  costCap: Number(j.costCapEur),
  models: j.models,
  log: j.log,
  checks:
    j.kind === "plan"
      ? (j.checks ?? []).map(({ hash: _, ...c }) => ({ ...c, history: j.checkLog?.[c.key] ?? [] }))
      : [],
  brief: j.kind === "plan" && j.brief ? { ...j.brief, notes: j.notes ?? "" } : null,
  createdAt: j.createdAt.toISOString(),
  finishedAt: iso(j.finishedAt),
});

/** Jobs of the platform's topics: one, a topic's, or the newest of all (optionally by status). */
const jobRows = (sql: Sql, where: { id: string } | { topicId: string } | { statuses: readonly string[] | null }) => sql<
  JobViewRow[]
>`
  select j.id, j.topic_id, t.title as topic_title, b.key as block_key, j.state->'path'->>'projectKey' as project_key, j.version_id, j.kind, j.status, j.stage, j.stepwise, j.wait_reason, j.output,
         j.cost_eur, j.cost_cap_eur, j.attempts, j.models, j.log, j.state->'checks' as checks, j.state->'checkLog' as check_log, j.state->'brief' as brief, j.state->>'notes' as notes,
         j.error, j.created_at, j.finished_at, j.run_after, j.updated_at,
         coalesce(j.locked_until > now(), false) as locked,
         -- Hanging: due for long, and no worker at work on any job (one that is waits its turn; the portal's #196).
         (j.status in ('queued', 'running') and coalesce(j.locked_until <= now(), true) and j.run_after < now() - ${STUCK_AFTER}::interval
           and not exists (select 1 from kit_jobs w where w.locked_until > now()) and t.paused_at is null) as stuck
  from kit_jobs j join kit_topics t on t.id = j.topic_id left join kit_blocks b on b.id = j.block_id
  where t.tenant_id is null and ${"id" in where ? sql`j.id = ${where.id}` : "topicId" in where ? sql`j.topic_id = ${where.topicId}` : where.statuses ? sql`j.status = any(${where.statuses as string[]}::text[])` : sql`true`}
  order by j.created_at desc
  limit ${"topicId" in where ? 1000 : 100}`;

export async function kitJob(sql: Sql, id: string) {
  const [j] = await jobRows(sql, { id });
  if (!j) throw notFound("factory job");
  return jobView(j);
}
export const kitJobs = async (sql: Sql, topicId: string) => (await jobRows(sql, { topicId })).map(jobView);
/** The newest jobs of all the platform's topics (a console view; the portal shows them per topic). */
export const allKitJobs = async (sql: Sql, statuses: readonly string[] | null) =>
  (await jobRows(sql, { statuses })).map(jobView);

export async function startKitJob(
  sql: Sql,
  topicId: string,
  blockKey: string,
  body: {
    kind: "write" | "check";
    versionId?: string;
    sourceUrls: string[];
    notes: string;
    costCap: number;
    stepwise: boolean;
  },
): Promise<string> {
  const [block] = await sql<
    { id: string }[]
  >`select id from kit_blocks where topic_id = ${topicId} and key = ${blockKey}`;
  if (!block) throw notFound("block");
  if (body.kind === "check") {
    if (!body.versionId) throw invalid("versionId: the draft to check");
    const [v] = await sql<
      { status: string }[]
    >`select status from kit_block_versions where id = ${body.versionId} and block_id = ${block.id}`;
    if (!v) throw notFound("block version");
    if (v.status !== "draft")
      throw new AuthError(409, "kit_version_fixed", `the version is ${v.status}: only drafts are checked`);
  }
  const state = { sourceUrls: body.sourceUrls, notes: body.notes };
  // One job per block: the check and the insert under the block's lock, so two at the same moment
  // don't both find it free.
  return (await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`kit_block:${block.id}`}))`;
    const [busy] =
      await tx`select 1 from kit_jobs where block_id = ${block.id} and status in ('queued', 'running', 'waiting')`;
    if (busy) throw new AuthError(409, "kit_job_running", "a job for this block is running already");
    const [job] = await tx<{ id: string }[]>`
      insert into kit_jobs (topic_id, block_id, version_id, kind, stage, state, cost_cap_eur, stepwise, created_by)
      values (${topicId}, ${block.id}, ${body.versionId ?? null}, ${body.kind}, 'sources', ${tx.json(state)}, ${body.costCap}, ${body.stepwise}, null)
      returning id`;
    return job!.id;
  })) as string;
}

/** The next step for many blocks at once: write every block without a version, or check every draft with gaps a check can close. */
export async function startKitJobs(
  sql: Sql,
  topicId: string,
  body: { kind: "write" | "check"; costCap: number; stepwise: boolean },
): Promise<{ started: string[]; skipped: string[] }> {
  const topic = await topicView(sql, topicId);
  const due = topic.blockList.filter((b) =>
    body.kind === "write"
      ? b.versions.length === 0
      : b.versions[0]?.status === "draft" && b.versions[0].gaps.some((g) => g !== "based_on_not_approved"),
  );
  const started: string[] = [];
  const skipped: string[] = [];
  for (const b of due) {
    try {
      await startKitJob(sql, topicId, b.key, {
        kind: body.kind,
        versionId: body.kind === "check" ? b.versions[0]!.id : undefined,
        sourceUrls: [],
        notes: "",
        costCap: body.costCap,
        stepwise: body.stepwise,
      });
      started.push(b.key);
    } catch (err) {
      if (!(err instanceof AuthError) || err.status !== 409) throw err;
      skipped.push(b.key);
    }
  }
  return { started, skipped };
}

/** A job waiting at its cap goes on with a higher one. */
export async function resumeKitJob(sql: Sql, id: string, costCap: number): Promise<void> {
  const job = await kitJob(sql, id);
  if (job.status !== "waiting") throw new AuthError(409, "kit_job_not_waiting", `the job is ${job.status}`);
  if (job.waitReason === "step")
    throw new AuthError(409, "kit_job_at_step", "the job waits at a step: approve it or send it back");
  if (costCap <= job.costEur) throw invalid(`costCap: above what it spent (${job.costEur.toFixed(2)} €)`);
  await sql`update kit_jobs set status = 'queued', wait_reason = null, cost_cap_eur = ${costCap}, run_after = now(), updated_at = now() where id = ${id} and status = 'waiting'`;
}

/** Whether the job may run again now, and (a design) go back to the step asked for. */
function assertRetryable(job: Awaited<ReturnType<typeof kitJob>>, stage: string | undefined): void {
  const atStep = job.status === "waiting" && job.waitReason === "step" && Boolean(stage);
  const idle =
    atStep ||
    job.status === "failed" ||
    job.status === "cancelled" ||
    ((job.status === "queued" || job.status === "running") && (job.stuck || job.retryAt !== null));
  if (!idle)
    throw new AuthError(
      409,
      "kit_job_not_retryable",
      `the job is ${job.status}${job.status === "running" ? " and works on its step" : ""}`,
    );
  if (stage) {
    if (job.kind !== "plan") throw invalid("stage: only a design goes back to an earlier step");
    const now = PLAN_ORDER.indexOf(job.stage ?? "finish");
    if (PLAN_ORDER.indexOf(stage) > (now < 0 ? PLAN_ORDER.length : now))
      throw new AuthError(409, "kit_job_step_not_reached", `the design has not reached ${stage} yet`);
  }
}

/**
 * A job that failed, hangs, waits for its next attempt or was cancelled runs its step again now,
 * with fresh attempts. A design can also go back to an earlier step it reached.
 */
export async function retryKitJob(sql: Sql, id: string, stage?: string): Promise<{ stage: string | null }> {
  const job = await kitJob(sql, id);
  assertRetryable(job, stage);
  const [busy] =
    job.kind === "plan"
      ? await sql`select 1 from kit_jobs where topic_id = ${job.topicId} and kind = 'plan' and status in ('queued', 'running', 'waiting') and id <> ${id}`
      : await sql`select 1 from kit_jobs j join kit_blocks b on b.id = j.block_id where j.topic_id = ${job.topicId} and b.key = ${job.blockKey} and j.status in ('queued', 'running', 'waiting') and j.id <> ${id}`;
  if (busy) throw new AuthError(409, "kit_job_running", "another job for this works already");
  const [row] = await sql<{ stage: string | null }[]>`
    update kit_jobs set status = 'queued', stage = coalesce(${stage ?? null}, stage), attempts = 0,
      state = case when ${stage ?? null}::text is null then state
        else jsonb_set(state - 'review' - 'revision' - 'revisions', '{redo}', jsonb_build_object('stage', ${stage ?? null}::text, 'fresh', true)) end,
      error = null, wait_reason = null, output = null,
      locked_until = null, run_after = now(), finished_at = null, updated_at = now(),
      log = case when jsonb_array_length(log) >= 100 then log else log || ${sql.json([{ at: new Date().toISOString(), stage: stage ?? job.stage ?? "", note: "started again by a person" }])}::jsonb end
    where id = ${id}
    returning stage`;
  return { stage: row?.stage ?? null };
}

async function atStep(sql: Sql, id: string) {
  const job = await kitJob(sql, id);
  if (job.status !== "waiting" || job.waitReason !== "step" || !job.output) {
    throw new AuthError(
      409,
      "kit_job_not_at_step",
      `the job is ${job.status}${job.waitReason ? ` (${job.waitReason})` : ""}, not at a step`,
    );
  }
  const [row] = await sql<{ state: Record<string, unknown> }[]>`select state from kit_jobs where id = ${id}`;
  return { job, state: row!.state };
}

/** The step is right: the job goes on with the next one. */
export async function approveKitStep(sql: Sql, id: string): Promise<void> {
  const { job } = await atStep(sql, id);
  const decision = (job.output?.data as { decision?: { structural: string[] } } | undefined)?.decision;
  if (decision?.structural.length) {
    throw new AuthError(
      409,
      "kit_plan_invalid",
      `the design can't go into the kit as it is: ${decision.structural.slice(0, 3).join("; ")}. Send it back or plan it anew`,
    );
  }
  await sql`update kit_jobs set status = 'queued', wait_reason = null, output = null, run_after = now(), updated_at = now() where id = ${id} and status = 'waiting'`;
}

/** The step goes back with what to change: a writing or planning step runs again, a block's check sends it to a repair. */
export async function returnKitStep(sql: Sql, id: string, feedback: string): Promise<void> {
  const { job, state } = await atStep(sql, id);
  const output = job.output!;
  const next: Record<string, unknown> = { ...state, feedback };
  if (output.returnTo === "repair")
    next.fix = { from: output.stage, findings: [`A person reviewing this step: ${feedback}`] };
  await sql`
    update kit_jobs set status = 'queued', wait_reason = null, output = null, stage = ${output.returnTo}, state = ${sql.json(next as never)}, run_after = now(), updated_at = now()
    where id = ${id} and status = 'waiting'`;
}

/** A plan job on a topic: objectives, structure, didactics, critique, then into the kit. */
export async function startKitPlan(
  sql: Sql,
  topicId: string,
  body: {
    goal: string;
    audience: string;
    targetLevel: KitLevel;
    hours: number;
    notes: string;
    stepwise: boolean;
    costCap: number;
  },
): Promise<string> {
  await topicOf(sql, topicId);
  const [busy] =
    await sql`select 1 from kit_jobs where topic_id = ${topicId} and kind = 'plan' and status in ('queued', 'running', 'waiting')`;
  if (busy) throw new AuthError(409, "kit_job_running", "a plan for this topic is running already");
  const state = {
    notes: body.notes,
    brief: { goal: body.goal, audience: body.audience, targetLevel: body.targetLevel, hours: body.hours },
  };
  const [job] = await sql<{ id: string }[]>`
    insert into kit_jobs (topic_id, kind, stage, state, cost_cap_eur, stepwise, created_by)
    values (${topicId}, 'plan', 'understand', ${sql.json(state)}, ${body.costCap}, ${body.stepwise}, null)
    returning id`;
  return job!.id;
}

/** A path job for a project of a topic: brief, specification, milestones, lessons, tests, then into the kit. */
export async function startKitPath(
  sql: Sql,
  topicId: string,
  body: {
    projectKey: string;
    idea: string;
    goal: string;
    learner: string;
    hours: number;
    notes: string;
    stepwise: boolean;
    costCap: number;
  },
): Promise<string> {
  await topicOf(sql, topicId);
  const [busy] = await sql`
    select 1 from kit_jobs where topic_id = ${topicId} and kind = 'path' and status in ('queued', 'running', 'waiting') and state->'path'->>'projectKey' = ${body.projectKey}`;
  if (busy) throw new AuthError(409, "kit_job_running", `a path for ${body.projectKey} is running already`);
  const state = {
    path: {
      projectKey: body.projectKey,
      idea: body.idea,
      goal: body.goal,
      learner: body.learner,
      hours: body.hours,
      notes: body.notes,
    },
  };
  const [job] = await sql<{ id: string }[]>`
    insert into kit_jobs (topic_id, kind, stage, state, cost_cap_eur, stepwise, created_by)
    values (${topicId}, 'path', 'brief', ${sql.json(state)}, ${body.costCap}, ${body.stepwise}, null)
    returning id`;
  return job!.id;
}

/** Whether a job can still be cancelled; its kind, so a person's order goes to the portal. */
export async function cancellable(sql: Sql, id: string): Promise<{ kind: string }> {
  const job = await kitJob(sql, id);
  if (!["queued", "running", "waiting"].includes(job.status))
    throw new AuthError(409, "kit_job_finished", `the job is ${job.status}`);
  return { kind: job.kind };
}

/**
 * Cancels a queued, running or waiting job. A person's course order isn't cancelled here: the
 * portal does it (the kit_order_cancel platform job), so their order hears of it (refund, notice).
 */
export async function cancelKitJob(sql: Sql, id: string): Promise<void> {
  const job = await cancellable(sql, id);
  if (job.kind === "order")
    throw new AuthError(409, "kit_order_in_portal", "a person's course order is cancelled through the portal");
  await sql`update kit_jobs set status = 'cancelled', locked_until = null, finished_at = now(), updated_at = now() where id = ${id}`;
}
