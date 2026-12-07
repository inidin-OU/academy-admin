import type { Sql } from "./db.js";

/**
 * A version's units as a table (portal ADR 0505 part 3): each unit of its check list with the latest
 * review result, the units check's word on whether it is there, how many rounds it took, and the next
 * step. Read from the portal's tables: kit_block_versions.checklist and kit_unit_results. After three
 * rounds a finding goes to a second opinion (portal ADR 0505 part 4): one that doesn't hold counts as
 * passed, one that holds, and any finding past its rounds, is for a person.
 */
export type UnitState = "passed" | "failed" | "cannot_check" | "unchecked" | "missing" | "for_person" | "not_reviewed";
export type UnitNext = "keep" | "repair" | "person" | "review" | "write";

export interface UnitRow {
  key: string;
  kind: string;
  title: string;
  state: UnitState;
  next: UnitNext;
  problem: string;
  fix: string;
  criterion: string;
  rounds: number;
  /** The second opinion after three rounds, on the unit as it is now; null without one. */
  opinion: { holds: boolean; reason: string } | null;
}

/** A unit's draft and its two corrections (portal ADR 0505 part 4). */
const MAX_ROUNDS = 3;

interface ListUnit {
  key: string;
  kind: string;
  title: string;
}
interface Latest {
  unitKey: string;
  status: "passed" | "failed" | "cannot_check" | "unchecked";
  problem: string;
  fix: string;
  criterion: string;
  fingerprint: string;
  rounds: number;
}
interface Opinion {
  unitKey: string;
  status: string;
  reason: string;
  fingerprint: string;
}

const NEXT: Record<UnitState, UnitNext> = {
  passed: "keep",
  failed: "repair",
  cannot_check: "person",
  for_person: "person",
  unchecked: "review",
  not_reviewed: "review",
  missing: "write",
};

/** The table, or null for a version written without a check list. */
export async function unitTable(
  sql: Sql,
  versionId: string,
  unitsCheck: { results?: { key: string; passed: boolean; note?: string }[] } | undefined,
): Promise<UnitRow[] | null> {
  const [row] = await sql<{ checklist: { units: ListUnit[] } | null }[]>`
    select checklist from kit_block_versions where id = ${versionId}`;
  if (!row?.checklist) return null;
  const latest = await sql<Latest[]>`
    select distinct on (unit_key) unit_key, status, problem, fix, criterion, fingerprint,
           count(*) over (partition by unit_key)::int as rounds
    from kit_unit_results where version_id = ${versionId} and check_kind = 'review'
    order by unit_key, created_at desc, round desc`;
  const byKey = new Map(latest.map((l) => [l.unitKey, l]));
  const opinions = await sql<Opinion[]>`
    select distinct on (unit_key) unit_key, status, reason, fingerprint
    from kit_unit_results where version_id = ${versionId} and check_kind = 'second_opinion'
    order by unit_key, created_at desc, round desc`;
  // A second opinion counts for the text it was given on.
  const opinionOf = new Map(
    opinions.filter((o) => byKey.get(o.unitKey)?.fingerprint === o.fingerprint).map((o) => [o.unitKey, o]),
  );
  const missing = new Set(
    (unitsCheck?.results ?? []).filter((r) => !r.passed && r.note?.startsWith("missing")).map((r) => r.key),
  );
  const units = [...row.checklist.units, { key: "_whole", kind: "block", title: "" }];
  return units.map((u) => unitRow(u, byKey.get(u.key), opinionOf.get(u.key), missing.has(u.key)));
}

/** What the review found on a unit, and how many rounds it took. */
const found = (r: Latest | undefined) =>
  r ? { problem: r.problem, fix: r.fix, criterion: r.criterion, rounds: r.rounds } : NOTHING;
const NOTHING = { problem: "", fix: "", criterion: "", rounds: 0 };

/** One unit's row: its state from the review, a second opinion and the units check; its next step. */
function unitRow(u: ListUnit, r: Latest | undefined, o: Opinion | undefined, missing: boolean): UnitRow {
  const reviewed: UnitState = o?.status === "passed" ? "passed" : (r?.status ?? "not_reviewed");
  const state: UnitState = u.kind === "media" ? "for_person" : missing ? "missing" : reviewed;
  // A finding past its rounds, or one a second opinion upheld, is for a person, not another repair.
  const spent = state === "failed" && (!!o || (r?.rounds ?? 0) >= MAX_ROUNDS);
  return {
    key: u.key,
    kind: u.kind,
    title: u.title,
    state,
    next: spent ? "person" : NEXT[state],
    ...found(r),
    opinion: o ? { holds: o.status !== "passed", reason: o.reason } : null,
  };
}
