import { t, type MessageKey } from "@/lib/i18n";

/** The topic kits' words, as the console's API (kits-catalog.ts) and the portal use them. */
export const KIT_LANGUAGES = ["en", "de", "fr", "es", "it", "et"] as const;
export const LAB_LANGUAGES = ["python", "javascript", "go", "java", "powershell", "php", "cobol"] as const;
export const LEVELS = ["beginner", "intermediate", "advanced", "expert"] as const;
export const PLAN_STEPS = ["understand", "objectives", "structure", "didactics", "critique"] as const;
export const JOB_FILTERS = ["active", "queued", "running", "waiting", "done", "failed", "cancelled"] as const;
export const REGISTER_STATUSES = ["pending", "ok", "changed", "withdrawn", "gone"] as const;

/** Who reads the kits, and who approves and blocks (the API's reviewRead and review guards). */
export const readsKits = (roles: readonly string[]) =>
  roles.some((r) => ["admin", "content", "auditor", "reviewer"].includes(r));
export const reviewsKits = (roles: readonly string[]) =>
  roles.some((r) => ["admin", "content", "reviewer"].includes(r));

export interface KitJob {
  id: string;
  topicId: string;
  topicTitle: string;
  blockKey: string | null;
  projectKey: string | null;
  versionId: string | null;
  kind: string;
  status: string;
  stepwise: boolean;
  waitReason: "cost" | "step" | null;
  output: { stage: string; returnTo: string; data: unknown } | null;
  stage: string | null;
  error: string | null;
  attempts: number;
  maxAttempts: number;
  retryAt: string | null;
  stuck: boolean;
  /** A worker holds it right now. */
  working?: boolean;
  costEur: number;
  costCap: number;
  models: Record<string, { provider: string; model: string; calls: number; costEur: number }>;
  log: { at: string; stage: string; note: string }[];
  createdAt: string;
  finishedAt: string | null;
}

/** What a person can do with a job now, as the API allows it. */
export function jobActions(j: Pick<KitJob, "kind" | "status" | "waitReason" | "stuck" | "retryAt">) {
  const open = j.status === "queued" || j.status === "running" || j.status === "waiting";
  const atStep = j.status === "waiting" && j.waitReason === "step";
  return {
    // A person's course order too: the portal cancels it, with its refund and notice.
    cancel: open,
    resume: j.status === "waiting" && j.waitReason === "cost",
    approve: atStep,
    sendBack: atStep,
    retry:
      j.status === "failed" ||
      j.status === "cancelled" ||
      ((j.status === "queued" || j.status === "running") && (j.stuck || j.retryAt !== null)),
    // A design can also go back to an earlier step, also while it waits at one.
    restartFrom: j.kind === "plan" && (atStep || j.status === "failed" || j.status === "cancelled"),
  };
}

export const euro = (n: number) => `${n.toFixed(2)} €`;

/** A course's overview (GET /kits/:id/overview): its phase, its blocks' states, what runs and what waits for a person. */
export const PHASES = ["plan", "write", "review", "publish"] as const;
export type Phase = (typeof PHASES)[number];
export type BlockState =
  | "approved"
  | "waitsApproval"
  | "needsLook"
  | "blocked"
  | "working"
  | "inLine"
  | "retrying"
  | "stopped"
  | "atStep"
  | "failed"
  | "notStarted";
/**
 * What would hold a block's run up, found with the portal's estimate before it starts (its ADR 0505
 * part 4): a task without a model, a model without a price, a quorum the providers set can't reach.
 */
export type EstimateIssue =
  | { kind: "task_unconfigured"; task: string; message: string }
  | { kind: "price_missing"; task: string; provider: string; model: string }
  | { kind: "quorum_unreachable"; voters: number; agree: number; available: number };

/** An issue as the console says it. */
export function issueText(i: EstimateIssue): string {
  switch (i.kind) {
    case "task_unconfigured":
      return t("kits.course.start.issue.taskUnconfigured", { task: i.task });
    case "price_missing":
      return t("kits.course.start.issue.priceMissing", { task: i.task, provider: i.provider, model: i.model });
    case "quorum_unreachable":
      return t("kits.course.start.issue.quorumUnreachable", { available: i.available, agree: i.agree });
  }
}

export interface OverviewBlock {
  key: string;
  number: string;
  title: string;
  minutes: number;
  cost: number;
  state: BlockState;
  jobId: string | null;
  versionId: string | null;
  gaps: string[];
  error: string | null;
  stage: string | null;
  step: number | null;
  position: number | null;
  jobSpent: number | null;
  jobCap: number | null;
}
export interface Overview {
  phase: Phase;
  pausedAt: string | null;
  now: { jobId: string; number: string; title: string; stage: string | null; step: number | null; steps: number }[];
  other: {
    id: string;
    kind: string;
    status: string;
    stage: string | null;
    waitReason: string | null;
    working: boolean;
    error: string | null;
  }[];
  counts: Record<BlockState, number>;
  total: number;
  workers: number;
  etaMinutes: number | null;
  blockMinutes: number | null;
  /** What a block costs about with the current models and effort (portal ADR 0418). */
  blockEstimate: {
    eur: number;
    rough: boolean;
    complete: boolean;
    /** What would hold a run up (portal ADR 0505 part 4). */
    issues: EstimateIssue[];
    computedAt: string;
  } | null;
  budget: number | null;
  spent: number;
  todo: {
    approve: number;
    look: { number: string; title: string; gaps: string[] }[];
    stopped: { number: string; title: string; jobId: string }[];
    failed: { number: string; title: string; jobId: string; error: string | null }[];
    atStep: { number: string; title: string; jobId: string }[];
    budgetUsed: boolean;
  };
  modules: {
    key: string;
    number: number;
    title: string;
    goal: string;
    ready: number;
    cost: number;
    blocks: OverviewBlock[];
  }[];
  courseWideCost: number;
}

/** An action of a kit page: runs the call, shows its failure, loads the page again. */
export type KitAct = (fn: () => Promise<unknown>) => Promise<unknown>;

/** How many things wait for a person on a course: each kind of to-do once, each failed block and step on its own. */
export function needsCount(todo: Overview["todo"]): number {
  return (
    (todo.approve > 0 ? 1 : 0) +
    (todo.look.length > 0 ? 1 : 0) +
    (todo.stopped.length > 0 || todo.budgetUsed ? 1 : 0) +
    todo.failed.length +
    todo.atStep.length
  );
}

/** A text of the catalogue, or "" where it has none: t() gives the key back then, which must never show. */
const known = (key: string) => {
  const text = t(key as MessageKey);
  return text === key ? "" : text;
};
/** A factory step's name ("" for a step without a text, so a caller can fall back). */
export const stageText = (stage: string | null) => (stage ? known(`kits.course.stages.${stage}`) : "");
/** A job that is no block's (a design, a path, a translation …) by its kind, as the overview names it. */
export const kindText = (kind: string) => known(`kits.course.kinds.${kind}`) || kind;
