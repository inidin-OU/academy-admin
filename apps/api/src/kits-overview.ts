/** The course factory's overview: budgets, pausing, the course at a glance, and finishing a module. */
import { AuthError } from "./auth.js";
import type { Sql } from "./db.js";
import { resumeKitJob, retryKitJob, startKitJob, topicView } from "./kits-store.js";

/**
 * What would hold a block's run up, found with the portal's estimate before it starts (its ADR 0505
 * part 4): a task without a model, a model without a price, a quorum the providers set can't reach.
 */
export type EstimateIssue =
  | { kind: "task_unconfigured"; task: string; message: string }
  | { kind: "price_missing"; task: string; provider: string; model: string }
  | { kind: "quorum_unreachable"; voters: number; agree: number; available: number };

// ── One budget per course and the course at a glance (portal ADR 0410) ──

/**
 * What one job may spend on its own: a safety net under the course's budget, not a person's setting.
 * Kept with the factory's other caps in platform_settings 'courseCostCaps' (jobWriteEur, jobCheckEur;
 * the portal's kits/cost-caps.ts reads the same row), so every money figure of the factory comes from
 * the database; these are its values until the row says otherwise.
 */
export const JOB_SAFETY_EUR = { write: 5, check: 3 } as const;
/** The safety net of one job, from the factory's caps in the database or the defaults above. */
export async function jobSafety(sql: Sql): Promise<{ write: number; check: number }> {
  const [row] = await sql<
    { value: Record<string, unknown> | null }[]
  >`select value from platform_settings where key = 'courseCostCaps'`;
  const v = row?.value && typeof row.value === "object" ? row.value : {};
  const eur = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) && x > 0 && x <= 1000 ? x : d);
  return { write: eur(v.jobWriteEur, JOB_SAFETY_EUR.write), check: eur(v.jobCheckEur, JOB_SAFETY_EUR.check) };
}

/**
 * The course's budget: what all its jobs may spend together. Raised, the jobs waiting at a cost limit
 * go on (their own safety net lifted with it) while the course has room left; lowered or kept, they
 * wait. The portal's worker checks the budget before each call. One transaction, under the course's
 * row lock, so two changes at once don't both let jobs go on.
 */
export async function setTopicBudget(sql: Sql, topicId: string, budget: number): Promise<{ resumed: number }> {
  return (await sql.begin(async (tx) => {
    const [t] = await tx<
      { budget: string | null }[]
    >`select budget_eur as budget from kit_topics where id = ${topicId} and tenant_id is null for update`;
    if (!t) throw new AuthError(404, "not_found", "topic not found");
    await tx`update kit_topics set budget_eur = ${budget}, updated_at = now() where id = ${topicId}`;
    if (t.budget !== null && budget <= Number(t.budget)) return { resumed: 0 };
    const [room] = await tx<
      { left: string }[]
    >`select ${budget}::numeric - coalesce(sum(cost_eur), 0) as left from kit_jobs where topic_id = ${topicId}`;
    if (Number(room!.left) <= 0) return { resumed: 0 };
    const safety = await jobSafety(tx as unknown as Sql);
    const resumed = await tx`
      update kit_jobs set status = 'queued', wait_reason = null, cost_cap_eur = greatest(cost_cap_eur, cost_eur + ${safety.check}), run_after = now(), updated_at = now()
      where topic_id = ${topicId} and status = 'waiting' and wait_reason = 'cost'
      returning id`;
    return { resumed: resumed.length };
  })) as { resumed: number };
}

/**
 * Pauses a course or lets it go on (portal ADR 0411): paused, the portal's workers take none of its
 * jobs and a job at work stops before its next model call, back in line with what it has.
 */
export async function setTopicPaused(sql: Sql, topicId: string, paused: boolean): Promise<void> {
  const [t] = await sql`
    update kit_topics set paused_at = case when ${paused}::boolean then coalesce(paused_at, now()) end, updated_at = now()
    where id = ${topicId} and tenant_id is null returning id`;
  if (!t) throw new AuthError(404, "not_found", "topic not found");
}

/** Where a block stands, in one word a person can read. */
export const BLOCK_STATES = [
  "approved",
  "waitsApproval",
  "needsLook",
  "blocked",
  "working",
  "inLine",
  "retrying",
  "stopped",
  "atStep",
  "failed",
  "notStarted",
] as const;
/** One of the block states above. */
export type BlockState = (typeof BLOCK_STATES)[number];
/** The stages of writing a block, in order: "step n of 9" (a repair belongs to the check that asked for it; portal ADR 0505 added the check list and the units check). */
export const BLOCK_STAGES = [
  "sources",
  "checklist",
  "write",
  "units",
  "originality",
  "run",
  "review",
  "claims",
  "security",
] as const;
/** The course's way from idea to course, as a person sees it (the sources are part of writing a block). */
export const PHASES = ["plan", "write", "review", "publish"] as const;

interface LatestJob {
  id: string;
  blockId: string;
  kind: string;
  status: string;
  stage: string | null;
  waitReason: string | null;
  error: string | null;
  locked: boolean;
  position: string | null;
  costEur: string;
  costCapEur: string;
}

/** The portal's kept block estimate (its ADR 0418), as stored. */
interface KeptEstimate {
  eur: string;
  detail: { basis?: string; complete?: boolean; issues?: EstimateIssue[] } | null;
  computedAt: Date;
}

/** The kept estimate as the overview shows it: what a block costs about, and what would hold a run up. */
function estimateView(e: KeptEstimate | undefined) {
  if (!e || Number(e.eur) <= 0) return null;
  return {
    eur: Number(e.eur),
    rough: e.detail?.basis !== "history",
    complete: e.detail?.complete !== false,
    issues: e.detail?.issues ?? [],
    computedAt: e.computedAt.toISOString(),
  };
}

type TopicView = Awaited<ReturnType<typeof topicView>>;
type Block = TopicView["blockList"][number];
type Version = Block["versions"][number];

/** A job of the course itself (its design, sources, translations), not of one block. */
interface OtherJob {
  id: string;
  kind: string;
  status: string;
  stage: string | null;
  waitReason: string | null;
  locked: boolean;
  error: string | null;
}

/** Everything the overview reads, in this order: the topic, its money, its jobs, the pace and the settings. */
async function overviewRows(sql: Sql, id: string) {
  const topic = await topicView(sql, id);
  const [money] = await sql<{ budget: string | null; spent: string; pausedAt: Date | null }[]>`
    select t.budget_eur as budget, coalesce((select sum(cost_eur) from kit_jobs where topic_id = t.id), 0) as spent, t.paused_at
    from kit_topics t where t.id = ${id}`;
  // The newest job of each block, and its place among the jobs waiting for a worker in the order the worker takes them.
  const latest = await sql<LatestJob[]>`
    with line as (
      select id, row_number() over (order by jsonb_array_length(log) = 0, run_after) as position
      from kit_jobs where status in ('queued', 'running') and (locked_until is null or locked_until < now()) and error is null
    )
    select distinct on (j.block_id) j.id, j.block_id, j.kind, j.status, j.stage, j.wait_reason, j.error,
           coalesce(j.locked_until > now(), false) as locked, l.position, j.cost_eur, j.cost_cap_eur
    from kit_jobs j left join line l on l.id = j.id
    where j.topic_id = ${id} and j.block_id is not null
    order by j.block_id, j.created_at desc`;
  const others = await sql<OtherJob[]>`
    select id, kind, status, stage, wait_reason, coalesce(locked_until > now(), false) as locked, error from kit_jobs
    where topic_id = ${id} and block_id is null and status in ('queued', 'running', 'waiting', 'failed') order by created_at desc`;
  // How long a block took, from its first step to done, over the course's finished blocks.
  const [pace] = await sql<{ seconds: number | null }[]>`
    select avg(extract(epoch from (j.finished_at - (select min((l->>'at')::timestamptz) from jsonb_array_elements(j.log) l))))::float8 as seconds
    from kit_jobs j where j.topic_id = ${id} and j.kind = 'write' and j.status = 'done' and j.finished_at is not null and jsonb_array_length(j.log) > 0`;
  const [setting] = await sql<
    { value: { workers?: unknown } | null }[]
  >`select value from platform_settings where key = 'courseFactory'`;
  // What a block costs about with the platform's current models and effort: the portal's estimate (its ADR 0418), kept for half an hour.
  const [estimate] = await sql<KeptEstimate[]>`
    select eur, detail, computed_at from platform.ai_cost_estimates where tenant_id is null and kind = 'kit_block'`;
  const workers = typeof setting?.value?.workers === "number" ? setting.value.workers : 2;
  // What each block cost over all its jobs (earlier runs, retries, checks); the rest is the course's own work.
  const costRows = await sql<{ blockId: string | null; eur: string }[]>`
    select block_id, sum(cost_eur) as eur from kit_jobs where topic_id = ${id} group by block_id`;
  return { topic, money, latest, others, pace, estimate, workers, costRows };
}

/** The part of a block's state every state has: its job, its newest version, and what the job spent. */
function blockBase(j: LatestJob | undefined, v: Version | undefined) {
  return {
    jobId: j?.id ?? null,
    versionId: v?.id ?? null,
    gaps: v?.gaps ?? [],
    error: null as string | null,
    stage: null as string | null,
    step: null as number | null,
    position: null as number | null,
    // What the block's job spent and may spend on its own (the course's budget aside).
    jobSpent: j ? Number(j.costEur) : null,
    jobCap: j ? Number(j.costCapEur) : null,
  };
}

/** A block whose newest job is queued or running: at work, retrying after an error, or in line. */
function lineState(base: ReturnType<typeof blockBase>, j: LatestJob) {
  if (j.locked) {
    const step = BLOCK_STAGES.indexOf(j.stage as (typeof BLOCK_STAGES)[number]);
    return { ...base, state: "working" as BlockState, stage: j.stage, step: step < 0 ? null : step + 1 };
  }
  if (j.error) return { ...base, state: "retrying" as BlockState, error: j.error, stage: j.stage };
  return { ...base, state: "inLine" as BlockState, position: j.position == null ? null : Number(j.position) };
}

/** A written block without a job at work: approved, blocked, waiting for a look at its gaps, or for approval. */
function versionState(v: Version): BlockState {
  return (
    v.status === "approved"
      ? "approved"
      : v.status === "blocked"
        ? "blocked"
        : v.gaps.length
          ? "needsLook"
          : "waitsApproval"
  ) as BlockState;
}

/** One block's state: from its newest job first, else from its newest version. */
function blockState(j: LatestJob | undefined, b: Block) {
  const v = b.versions[0];
  const base = blockBase(j, v);
  if (j && (j.status === "queued" || j.status === "running")) return lineState(base, j);
  if (j?.status === "waiting")
    return { ...base, state: (j.waitReason === "cost" ? "stopped" : "atStep") as BlockState, stage: j.stage };
  if (j?.status === "failed") return { ...base, state: "failed" as BlockState, error: j.error, stage: j.stage };
  if (v)
    return {
      ...base,
      state: versionState(v),
    };
  return { ...base, state: "notStarted" as BlockState };
}

/** The course's modules with their blocks in order; blocks no module names go into a last module without a title. */
function moduleViews(topic: TopicView, latest: LatestJob[], costOf: Map<string, number>) {
  const jobOf = new Map(latest.map((j) => [j.blockId, j]));
  const byKey = new Map(topic.blockList.map((b) => [b.key, b]));
  const placed = new Set<string>();
  const groups = topic.modules.map((m) => ({
    key: m.key,
    title: m.title,
    goal: m.goal,
    keys: m.blocks.filter((k) => byKey.has(k)),
  }));
  for (const g of groups) for (const k of g.keys) placed.add(k);
  const loose = topic.blockList.filter((b) => !placed.has(b.key)).map((b) => b.key);
  if (loose.length) groups.push({ key: "", title: "", goal: "", keys: loose });
  return groups.map((g, mi) => {
    const blocks = g.keys.map((k, bi) => {
      const b = byKey.get(k)!;
      return {
        key: b.key,
        number: `${mi + 1}.${bi + 1}`,
        title: b.title,
        minutes: b.minutes,
        cost: Math.round((costOf.get(b.id) ?? 0) * 100) / 100,
        ...blockState(jobOf.get(b.id), b),
      };
    });
    const cost = Math.round(blocks.reduce((sum, b) => sum + b.cost, 0) * 100) / 100;
    return {
      key: g.key,
      number: mi + 1,
      title: g.title,
      goal: g.goal,
      blocks,
      cost,
      ready: blocks.filter((b) => b.state === "approved" || b.state === "waitsApproval").length,
    };
  });
}

type ModuleView = ReturnType<typeof moduleViews>[number];
type BlockView = ModuleView["blocks"][number];

/** Where the course stands on its way: designing, writing, waiting for review, or ready to publish. */
function overviewPhase(
  topic: TopicView,
  blocks: BlockView[],
  counts: Record<BlockState, number>,
  others: OtherJob[],
): (typeof PHASES)[number] {
  const planJob = others.find((o) => o.kind === "plan" && o.status !== "failed");
  const active = counts.working + counts.inLine + counts.retrying + counts.stopped + counts.atStep;
  const written = blocks.length > 0 && blocks.every((b) => b.versionId);
  return !topic.plan || blocks.length === 0 || planJob
    ? "plan"
    : active > 0 || !written
      ? "write"
      : counts.approved < blocks.length
        ? "review"
        : "publish";
}

/** What waits for a person: drafts to approve or look at, stopped and failed blocks, steps to approve. */
function overviewTodo(
  pick: (s: BlockState) => BlockView[],
  counts: Record<BlockState, number>,
  others: OtherJob[],
  budgetUsed: boolean,
) {
  return {
    approve: counts.waitsApproval,
    look: pick("needsLook").map((b) => ({ number: b.number, title: b.title, gaps: b.gaps })),
    stopped: pick("stopped").map((b) => ({ number: b.number, title: b.title, jobId: b.jobId! })),
    failed: pick("failed").map((b) => ({ number: b.number, title: b.title, jobId: b.jobId!, error: b.error })),
    atStep: [
      ...pick("atStep").map((b) => ({ number: b.number, title: b.title, jobId: b.jobId! })),
      ...others
        .filter((o) => o.status === "waiting" && o.waitReason === "step")
        .map((o) => ({ number: "", title: o.kind, jobId: o.id })),
    ],
    budgetUsed,
  };
}

/**
 * The course at a glance: its phase among five, what the factory does now, how far it got, about how
 * long the rest takes, what was spent against the budget, and what waits for a person; each block
 * with one state, in the course's order (modules, then blocks).
 */
export async function topicOverview(sql: Sql, id: string) {
  const { topic, money, latest, others, pace, estimate, workers, costRows } = await overviewRows(sql, id);
  const costOf = new Map(costRows.filter((r) => r.blockId).map((r) => [r.blockId!, Number(r.eur)]));
  const courseWideCost = Number(costRows.find((r) => !r.blockId)?.eur ?? 0);
  const modules = moduleViews(topic, latest, costOf);
  const blocks = modules.flatMap((m) => m.blocks);
  const counts = Object.fromEntries(BLOCK_STATES.map((s) => [s, blocks.filter((b) => b.state === s).length])) as Record<
    BlockState,
    number
  >;

  const phase = overviewPhase(topic, blocks, counts, others);
  const left = counts.working + counts.inLine + counts.retrying;
  const budget = money?.budget == null ? null : Number(money.budget);
  const spent = Number(money?.spent ?? 0);
  const pick = (s: BlockState) => blocks.filter((b) => b.state === s);
  return {
    phase,
    pausedAt: money?.pausedAt ? money.pausedAt.toISOString() : null,
    now: pick("working").map((b) => ({
      jobId: b.jobId!,
      number: b.number,
      title: b.title,
      stage: b.stage,
      step: b.step,
      steps: BLOCK_STAGES.length,
    })),
    other: others.map((o) => ({
      id: o.id,
      kind: o.kind,
      status: o.status,
      stage: o.stage,
      waitReason: o.waitReason,
      working: o.locked,
      error: o.error,
    })),
    counts,
    total: blocks.length,
    workers,
    etaMinutes: pace?.seconds && left > 0 ? Math.ceil((left * pace.seconds) / 60 / Math.max(1, workers)) : null,
    blockMinutes: pace?.seconds ? Math.round(pace.seconds / 60) : null,
    blockEstimate: estimateView(estimate),
    budget,
    spent,
    /** What the course's own work cost (its design, sources, translations), apart from the modules. */
    courseWideCost: Math.round(courseWideCost * 100) / 100,
    todo: overviewTodo(pick, counts, others, budget !== null && spent >= budget),
    modules,
  };
}

/** Gaps a check job can close by running its checks again and repairing; the others need a person (or a lab that runs the language). */
export const CHECKABLE_GAPS = new Set([
  "review_missing",
  "review_same_provider",
  "review_failed",
  "security_unchecked",
  "copy_unchecked",
  "copy_found",
  "examples_failed",
]);

/**
 * Finishes one module (one module complete, as the reference for the rest): writes its blocks
 * without a version, runs failed ones again, lets stopped ones go on with their own safety net,
 * checks drafts whose gaps a check can close, and puts all of them first in line. Gaps only a person can close (statements nothing proved, examples the lab can't run, a
 * thinner version) stay for the person; they are counted.
 */
export async function finishModule(sql: Sql, topicId: string, moduleKey: string) {
  const o = await topicOverview(sql, topicId);
  const m = o.modules.find((x) => x.key === moduleKey);
  if (!m || !moduleKey) throw new AuthError(404, "not_found", "module not found");
  // Like one block going on: nothing new while the course's budget is used up.
  if (o.todo.budgetUsed) throw new AuthError(409, "kit_budget_used", "the course's budget is used up: raise it first");
  const done = { started: 0, retried: 0, resumed: 0, checked: 0, working: 0, forYou: 0, ready: 0 };
  const jobs: string[] = [];
  const safety = await jobSafety(sql);
  for (const b of m.blocks) {
    if (b.state === "approved" || b.state === "waitsApproval") done.ready++;
    else if (b.state === "working" || b.state === "inLine") {
      done.working++;
      if (b.jobId) jobs.push(b.jobId);
    } else if (b.state === "notStarted") {
      jobs.push(
        await startKitJob(sql, topicId, b.key, {
          kind: "write",
          sourceUrls: [],
          notes: "",
          costCap: safety.write,
          stepwise: false,
        }),
      );
      done.started++;
    } else if (b.state === "failed" || b.state === "retrying") {
      await retryKitJob(sql, b.jobId!);
      jobs.push(b.jobId!);
      done.retried++;
    } else if (b.state === "stopped") {
      await resumeKitJob(sql, b.jobId!, Math.max(b.jobCap ?? 0, (b.jobSpent ?? 0) + safety.check));
      jobs.push(b.jobId!);
      done.resumed++;
    } else if (b.state === "needsLook" && b.versionId && b.gaps.some((g) => CHECKABLE_GAPS.has(g))) {
      jobs.push(
        await startKitJob(sql, topicId, b.key, {
          kind: "check",
          versionId: b.versionId,
          sourceUrls: [],
          notes: "",
          costCap: safety.check,
          stepwise: false,
        }),
      );
      done.checked++;
    } else done.forYou++;
  }
  // First in line: the worker takes the earliest due job (started ones before new ones).
  if (jobs.length)
    await sql`update kit_jobs set run_after = now() - interval '1 day', updated_at = now() where id = any(${jobs}::uuid[]) and status in ('queued', 'running')`;
  return done;
}

/** One stopped block goes on, with this much more on its own; the course's budget still applies. */
export async function letBlockGoOn(sql: Sql, topicId: string, blockKey: string, more: number) {
  const o = await topicOverview(sql, topicId);
  const b = o.modules.flatMap((m) => m.blocks).find((x) => x.key === blockKey);
  if (!b) throw new AuthError(404, "not_found", "block not found");
  if (b.state !== "stopped" || !b.jobId)
    throw new AuthError(409, "kit_block_not_stopped", "the block isn't stopped at a cost limit");
  if (o.todo.budgetUsed) throw new AuthError(409, "kit_budget_used", "the course's budget is used up: raise it first");
  await resumeKitJob(sql, b.jobId, (b.jobSpent ?? 0) + more);
  await sql`update kit_jobs set run_after = now() - interval '1 day' where id = ${b.jobId}`;
}
