import { createHash } from "node:crypto";
import { z } from "zod";

/*
 * The topic kits' words and rules (the portal's ADR 0179 and after), copied from the portal's
 * contracts (kits.ts, with what it takes from labs.ts, collab.ts and languages.ts) and its
 * kits/rules.ts. The portal's course factory reads what the console writes with these, so change
 * them only together with the portal.
 */

/** A kit is written in any portal language. */
export const kitLanguages = ["en", "de", "fr", "es", "it", "et"] as const;
export type KitLanguage = (typeof kitLanguages)[number];
export const labLanguages = ["python", "javascript", "go", "java", "powershell", "php", "cobol"] as const;
export type LabLanguage = (typeof labLanguages)[number];
export const kitLevels = ["beginner", "intermediate", "advanced", "expert"] as const;
export type KitLevel = (typeof kitLevels)[number];
export const kitBlockRoles = ["teaches", "practises", "proves"] as const;
export type KitBlockRole = (typeof kitBlockRoles)[number];
export const kitVariants = ["base", "short", "practice", "translation"] as const;
export type KitVariant = (typeof kitVariants)[number];
export const kitVersionStatuses = ["draft", "approved", "blocked"] as const;
export type KitVersionStatus = (typeof kitVersionStatuses)[number];
export const kitClaimKinds = ["version", "api", "default", "security", "law"] as const;
export const kitWorkPaths = ["public", "org_internal", "org_public"] as const;
export type KitWorkPath = (typeof kitWorkPaths)[number];
export const kitCheckKinds = ["execution", "review", "claims", "security", "originality", "units"] as const;
export type KitCheckKind = (typeof kitCheckKinds)[number];
export const kitParts = ["basics", "project", "closing", "elective"] as const;
export type KitPart = (typeof kitParts)[number];
export const kitJobKinds = ["write", "check", "plan", "path", "verify", "scout", "translate", "order"] as const;
export type KitJobKind = (typeof kitJobKinds)[number];
export const kitJobStatuses = ["queued", "running", "waiting", "done", "failed", "cancelled"] as const;
export type KitJobStatus = (typeof kitJobStatuses)[number];
/** A course design's steps a person can go back to. */
export const kitPlanSteps = ["understand", "objectives", "structure", "didactics", "critique"] as const;

export type KitVersionGap =
  | "examples_not_run"
  | "examples_failed"
  | "review_missing"
  | "review_same_provider"
  | "review_failed"
  | "claims_unproven"
  | "security_unchecked"
  | "copy_unchecked"
  | "copy_found"
  | "based_on_not_approved"
  // Less than the approved version it would replace (portal ADR 0406).
  | "thinner_than_approved"
  // A unit of the check list it was written to is missing (portal ADR 0505).
  | "units_missing";
export type KitProjectGap = "milestone_without_tests" | "tests_author_unknown" | "tests_same_provider";

export const KitKey = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9-]{0,59}$/, "lower-case letters, digits and hyphens, at most 60");
export const KitRuntime = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,3}){0,2}$/, "a version like 8.4");
const text = (max: number) => z.string().trim().min(1).max(max);
export const KitAuthor = z.object({ provider: text(200), model: text(200) });
export type KitAuthor = z.infer<typeof KitAuthor>;

// ── The lab's files and requests, as the portal's labs.ts and collab.ts ──

const LAB_FILE_NAME = /^(?=.{1,99}$)(?:[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}\/){0,3}[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
const LAB_MAX_FILES = 30;
const LAB_MAX_BYTES = 512 * 1024;
const LabFiles = z.record(z.string().regex(LAB_FILE_NAME), z.string().max(200_000)).superRefine((files, ctx) => {
  if (Object.keys(files).length > LAB_MAX_FILES)
    ctx.addIssue({ code: "custom", message: `at most ${LAB_MAX_FILES} files` });
  const bytes = Object.values(files).reduce((n, s) => n + new TextEncoder().encode(s).length, 0);
  if (bytes > LAB_MAX_BYTES) ctx.addIssue({ code: "custom", message: "the files are larger than 512 KB together" });
});
const LabHttpRequest = z.object({
  method: z.enum(["GET", "POST"]).default("GET"),
  path: z
    .string()
    .trim()
    .max(500)
    .regex(/^\/[^\s#]*$/),
  form: z.record(z.string().max(100), z.string().max(10_000)).optional(),
});
const KitRun = { stdin: z.string().max(10_000).optional(), http: z.array(LabHttpRequest).min(1).max(10).optional() };

// ── Topics and their competency graph ──

const KitTopicLanguage = {
  targetLanguage: z
    .string()
    .regex(/^[a-z]{2}(-[A-Z]{2})?$/)
    .nullable()
    .default(null),
  cefr: z.enum(["A1", "A2", "B1", "B2", "C1", "C2"]).nullable().default(null),
};

/** The platform's topics are always public: the portal's workPath (for an organisation's) has no place here. */
export const CreateKitTopicRequest = z.object({
  key: KitKey,
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(2000).default(""),
  language: z.enum(kitLanguages).default("de"),
  labLanguage: z.enum(labLanguages).nullable().default(null),
  runtimeVersion: KitRuntime.nullable().default(null),
  ...KitTopicLanguage,
});

export const UpdateKitTopicRequest = z.object({
  title: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  labLanguage: z.enum(labLanguages).nullable().optional(),
  runtimeVersion: KitRuntime.nullable().optional(),
  labEnvironmentId: z.uuid().nullable().optional(),
  targetLanguage: z
    .string()
    .regex(/^[a-z]{2}(-[A-Z]{2})?$/)
    .nullable()
    .optional(),
  cefr: z.enum(["A1", "A2", "B1", "B2", "C1", "C2"]).nullable().optional(),
  sourcesOnly: z.boolean().optional(),
});

export const KitCompetencyInput = z.object({
  key: KitKey,
  title: text(160),
  observable: text(500),
  level: z.enum(kitLevels),
  mandatory: z.boolean().default(true),
  evidence: text(1000),
  requires: z.array(KitKey).max(20).default([]),
});
export type KitCompetencyInput = z.infer<typeof KitCompetencyInput>;
export const SaveKitCompetenciesRequest = z.object({ competencies: z.array(KitCompetencyInput).max(300) });

// ── Blocks and their versions ──

export const SaveKitBlockRequest = z.object({
  title: text(160),
  competencies: z
    .array(z.object({ key: KitKey, role: z.enum(kitBlockRoles).default("teaches") }))
    .min(1)
    .max(12),
  minutes: z.number().int().min(3).max(60).default(10),
  brief: z.string().trim().max(8000).default(""),
});

const KitExample = z.object({
  key: KitKey,
  title: text(160),
  files: LabFiles,
  ...KitRun,
  expected: z.string().max(20_000).optional(),
  runtimeFrom: KitRuntime.optional(),
});
const KitTestFile = z.object({
  path: z.string().trim().min(1).max(200),
  contains: z.array(z.string().min(1).max(2000)).max(20).default([]),
  excludes: z.array(z.string().min(1).max(2000)).max(20).default([]),
  lint: z.boolean().default(false),
});
export const KitTest = z.object({
  key: KitKey,
  title: text(200),
  ...KitRun,
  adapter: z.enum(["io", "http", "unit", "static", "e2e"]).optional(),
  files: z.array(KitTestFile).max(20).optional(),
  expect: z.object({
    contains: z.array(z.string().min(1).max(2000)).max(20).default([]),
    excludes: z.array(z.string().min(1).max(2000)).max(20).default([]),
    status: z.number().int().min(100).max(599).optional(),
    passed: z.array(z.string().min(1).max(300)).max(100).optional(),
    minPassed: z.number().int().min(1).max(10_000).optional(),
  }),
});
export type KitTest = z.infer<typeof KitTest>;
const KitExercise = z.object({
  key: KitKey,
  title: text(160),
  task: text(4000),
  starter: LabFiles.default({}),
  solution: LabFiles,
  tests: z.array(KitTest).min(1).max(20),
});
const KitQuestion = z.object({
  key: KitKey,
  kind: z.enum(["choice", "scenario"]),
  prompt: text(2000),
  options: z.array(text(500)).min(2).max(6),
  correct: z.array(z.number().int().min(0).max(5)).min(1).max(6),
  why: text(2000),
});
const KitClaim = z.object({
  key: KitKey,
  sentence: text(600),
  kind: z.enum(kitClaimKinds),
  sourceUrl: z.url().max(2000).optional(),
  claimId: z.uuid().optional(),
});
const KitSource = z.object({
  url: z.url().max(2000),
  title: text(300),
  license: text(80),
  use: z.enum(["text", "code", "both", "understood"]),
});

/** A block's fixed anatomy. */
export const KitBlockBody = z.object({
  objectives: z.array(text(300)).min(1).max(10),
  explanation: text(60_000),
  examples: z.array(KitExample).max(20).default([]),
  exercises: z.array(KitExercise).max(20).default([]),
  mistakes: z
    .array(z.object({ title: text(200), symptom: text(2000), fix: text(2000) }))
    .max(20)
    .default([]),
  questions: z.array(KitQuestion).max(40).default([]),
  flashcards: z
    .array(z.object({ front: text(500), back: text(1000) }))
    .max(60)
    .default([]),
  claims: z.array(KitClaim).max(60).default([]),
  sources: z.array(KitSource).max(30).default([]),
  script: z.object({ text: text(20_000), minutes: z.number().int().min(1).max(60) }).optional(),
});
export type KitBlockBody = z.infer<typeof KitBlockBody>;

export const CreateKitVersionRequest = z.object({
  variant: z.enum(kitVariants).default("base"),
  basedOn: z.uuid().optional(),
  language: z.enum(kitLanguages).optional(),
  runtimeVersion: KitRuntime.nullable().optional(),
  author: KitAuthor.nullable().default(null),
  body: KitBlockBody,
});
export const UpdateKitVersionRequest = z.object({ author: KitAuthor.nullable().optional(), body: KitBlockBody });
export const BlockKitVersionRequest = z.object({ reason: text(1000) });
/**
 * A reviewer's judgement of claims the factory couldn't prove (portal ADR 0414): right or wrong, with
 * why; a statement about the law confirmed only with the source it rests on.
 */
export const JudgeKitClaimsRequest = z.object({
  verdicts: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(60),
        verdict: z.enum(["confirmed", "wrong"]),
        note: z.string().trim().min(3).max(1000),
        url: z.url().max(2000).optional(),
      }),
    )
    .min(1)
    .max(60),
});

// ── Module and project templates ──

export const SaveKitModuleRequest = z.object({
  title: text(160),
  goal: text(600),
  blocks: z.array(KitKey).min(1).max(30),
  finalTask: z.object({ title: text(200), task: text(4000), tests: z.array(KitTest).max(20).default([]) }),
  position: z.number().int().min(0).max(1000).default(0),
});

export const KitProjectLesson = z.object({
  why: z.string(),
  concepts: z.array(z.object({ block: z.string(), depth: z.enum(["short", "full"]), note: z.string() })),
  steps: z.array(z.object({ title: z.string(), text: z.string() })),
  task: z.string(),
  hints: z.array(z.string()),
  changes: z.record(z.string(), z.string()),
  deletes: z.array(z.string()),
});
export type KitProjectLesson = z.infer<typeof KitProjectLesson>;
const KitPathBrief = z.object({
  title: z.string(),
  summary: z.string(),
  runsAtEnd: z.string(),
  forThePerson: z.string(),
  fits: z.boolean(),
  adjustments: z.array(z.string()),
  alternatives: z.array(z.string()),
  openQuestions: z.array(z.string()),
});
const KitProjectPath = z.object({
  brief: KitPathBrief,
  layout: z.string(),
  basics: z.array(z.string()),
  electives: z.array(z.string()),
  learner: z.string(),
  rationale: z.string(),
});
export const KitMilestoneInput = z.object({
  key: KitKey,
  title: text(200),
  goal: text(2000),
  competencies: z.array(KitKey).max(20).default([]),
  tests: z.array(KitTest).max(30).default([]),
  lesson: KitProjectLesson.optional(),
});
export const SaveKitProjectRequest = z.object({
  title: text(200),
  summary: text(2000),
  spec: text(30_000),
  milestones: z.array(KitMilestoneInput).min(1).max(30),
  authors: z.object({ code: KitAuthor.optional(), tests: KitAuthor.optional() }).default({}),
  path: KitProjectPath.optional(),
});

export const ComposeKitCourseRequest = z.object({
  items: z
    .array(
      z.union([
        z.object({
          part: z.enum(kitParts),
          block: KitKey,
          variant: z.enum(kitVariants).optional(),
          language: z.enum(kitLanguages).optional(),
        }),
        z.object({
          part: z.enum(kitParts),
          module: KitKey,
          variant: z.enum(kitVariants).optional(),
          language: z.enum(kitLanguages).optional(),
        }),
        z.object({ part: z.literal("project"), milestone: KitKey }),
      ]),
    )
    .min(1)
    .max(200),
  language: z.enum(kitLanguages).optional(),
  translate: z.boolean().default(false),
  costCap: z.number().min(0).max(50).default(0),
});
export type ComposeItems = z.output<typeof ComposeKitCourseRequest>["items"];

// ── The factory's jobs ──

export const StartKitJobRequest = z.object({
  kind: z.enum(["write", "check"]).default("write"),
  versionId: z.uuid().optional(),
  sourceUrls: z.array(z.url().max(2000)).max(6).default([]),
  notes: z.string().trim().max(2000).default(""),
  /** The job's own safety net; the course's budget is what a person sets (portal ADR 0410). */
  costCap: z.number().min(0).max(20).default(0),
  stepwise: z.boolean().default(false),
});
export const ArchiveKitTopicRequest = z.object({ archived: z.boolean() });
export const StartKitJobsRequest = z.object({
  kind: z.enum(["write", "check"]),
  costCap: z.number().min(0).max(20).default(0),
  stepwise: z.boolean().default(false),
});
/** What the whole course may spend, over all its jobs (portal ADR 0410). */
export const SetKitBudgetRequest = z.object({ budget: z.number().min(1).max(10_000) });
/** Pauses a course (true) or lets it go on (false) (portal ADR 0411). */
export const SetKitPausedRequest = z.object({ paused: z.boolean() });
export const ResumeKitJobRequest = z.object({ costCap: z.number().min(0.1).max(50) });
export const RetryKitJobRequest = z.object({ stage: z.enum(kitPlanSteps).optional() });
export const StartKitPlanRequest = z.object({
  goal: text(1000),
  audience: text(2000),
  targetLevel: z.enum(kitLevels).default("advanced"),
  hours: z.number().int().min(4).max(200).default(30),
  notes: z.string().trim().max(4000).default(""),
  stepwise: z.boolean().default(true),
  costCap: z.number().min(0).max(50).default(0),
});
export const ReturnKitStepRequest = z.object({ feedback: text(4000) });
export const StartKitPathRequest = z.object({
  projectKey: KitKey,
  idea: text(2000),
  goal: text(1000),
  learner: text(2000),
  hours: z.number().int().min(2).max(200).default(20),
  notes: z.string().trim().max(4000).default(""),
  stepwise: z.boolean().default(true),
  costCap: z.number().min(0).max(50).default(0),
});

// ── Sources and languages ──

export const ApproveKitSourceRequest = z.object({
  url: z.url().max(2000),
  title: text(300).optional(),
  basis: text(1000),
  confirm: z.literal(true),
});
export const StartKitScoutRequest = z.object({ costCap: z.number().min(0).max(5).default(0) });
export const AddKitGivenSourceRequest = z.object({
  url: z.url().max(2000),
  title: text(300).optional(),
  scope: z.enum(["page", "section"]).default("page"),
  basis: text(1000),
  confirm: z.literal(true),
});
export const StartKitTranslationRequest = z.object({
  language: z.enum(kitLanguages),
  costCap: z.number().min(0).max(50).default(0),
});

// ── The rules, without the database (the portal's kits/rules.ts) ──

export interface KitCheckResult {
  key: string;
  passed: boolean;
  note?: string;
  basis?: "source" | "model";
  url?: string;
}
/** A check as stored on a version: made on the text with this hash. */
export interface StoredCheck {
  at: string;
  bodyHash: string;
  by: KitAuthor | null;
  passed: boolean;
  notes: string;
  results: KitCheckResult[];
}
export type StoredChecks = Partial<Record<KitCheckKind, StoredCheck>>;

/** The hash checks are bound to: the body as parsed (its keys in the schema's order). */
export const bodyHash = (body: KitBlockBody): string => createHash("sha256").update(JSON.stringify(body)).digest("hex");

/** What is wrong with a graph: a key twice, a requirement on an unknown key or on itself, a cycle. Null when none. */
export function graphProblem(competencies: readonly Pick<KitCompetencyInput, "key" | "requires">[]): string | null {
  const keys = new Set<string>();
  for (const c of competencies) {
    if (keys.has(c.key)) return `competency ${c.key} is given twice`;
    keys.add(c.key);
  }
  for (const c of competencies) {
    for (const r of c.requires) {
      if (r === c.key) return `competency ${c.key} requires itself`;
      if (!keys.has(r)) return `competency ${c.key} requires ${r}, which is not in the graph`;
    }
  }
  const requires = new Map(competencies.map((c) => [c.key, c.requires]));
  const state = new Map<string, "open" | "done">();
  const visit = (key: string, path: string[]): string | null => {
    if (state.get(key) === "done") return null;
    if (state.get(key) === "open")
      return `the requirements go round in a circle: ${[...path.slice(path.indexOf(key)), key].join(" → ")}`;
    state.set(key, "open");
    for (const r of requires.get(key) ?? []) {
      const found = visit(r, [...path, key]);
      if (found) return found;
    }
    state.set(key, "done");
    return null;
  };
  for (const c of competencies) {
    const found = visit(c.key, []);
    if (found) return found;
  }
  return null;
}

/** Providers compare by name, not by model: two models of one provider share its blind spots. */
export const sameProvider = (a: KitAuthor, b: KitAuthor) =>
  a.provider.trim().toLowerCase() === b.provider.trim().toLowerCase();

/** Blocks of a module that come before what they need. */
export function moduleOrderGaps(
  blocks: readonly { key: string; teaches: readonly string[] }[],
  requires: ReadonlyMap<string, readonly string[]>,
  taughtBefore: ReadonlySet<string>,
) {
  const taught = new Set(taughtBefore);
  const gaps: { block: string; missing: string[] }[] = [];
  for (const b of blocks) {
    const own = new Set(b.teaches);
    const missing = [...new Set(b.teaches.flatMap((c) => requires.get(c) ?? []))]
      .filter((r) => !taught.has(r) && !own.has(r))
      .sort();
    if (missing.length > 0) gaps.push({ block: b.key, missing });
    for (const c of b.teaches) taught.add(c);
  }
  return gaps;
}

/** Why a project template can't be approved yet: every milestone has tests, from another provider than the code. */
export function projectGaps(
  milestones: readonly { tests: readonly KitTest[] }[],
  authors: { code?: KitAuthor; tests?: KitAuthor },
): KitProjectGap[] {
  const gaps: KitProjectGap[] = [];
  if (milestones.some((m) => m.tests.length === 0)) gaps.push("milestone_without_tests");
  if (!authors.tests) gaps.push("tests_author_unknown");
  else if (authors.code && sameProvider(authors.code, authors.tests)) gaps.push("tests_same_provider");
  return gaps;
}

/** The test framework a lab base's unit checks run with (its building block). */
export const UNIT_FRAMEWORK: Record<string, string> = { "php-8.4": "phpunit", "python-3.12": "pytest" };

/** The project's files after each milestone: lessons 1…n applied in order. */
export function referenceStates(
  lessons: readonly ({ changes: Record<string, string>; deletes: readonly string[] } | null)[],
): (Record<string, string> | null)[] {
  const files: Record<string, string> = {};
  let broken = false;
  return lessons.map((l) => {
    if (!l || broken) return ((broken = true), null);
    for (const path of l.deletes) delete files[path];
    Object.assign(files, l.changes);
    return { ...files };
  });
}

/** Below this share of the approved explanation's length, a new one counts as thinner. */
const THINNER = 0.8;

/**
 * What a new version lost against the approved one it would replace (the portal's lostAgainst, ADR
 * 0406: never worse than approved). Each as a short line, none when it holds up.
 */
export function lostAgainst(draft: KitBlockBody, approved: KitBlockBody): string[] {
  const lost: string[] = [];
  const count = (name: string, a: number, b: number) => {
    if (a < b) lost.push(`${name}: ${b} → ${a}`);
  };
  count("objectives", draft.objectives.length, approved.objectives.length);
  count("examples", draft.examples.length, approved.examples.length);
  count("exercises", draft.exercises.length, approved.exercises.length);
  count("questions", draft.questions.length, approved.questions.length);
  count("flashcards", draft.flashcards.length, approved.flashcards.length);
  count("mistakes", draft.mistakes.length, approved.mistakes.length);
  count("claims", draft.claims.length, approved.claims.length);
  if (approved.explanation.length > 0 && draft.explanation.length < approved.explanation.length * THINNER) {
    lost.push(
      `explanation: ${Math.round((1 - draft.explanation.length / approved.explanation.length) * 100)}% shorter`,
    );
  }
  return lost;
}
