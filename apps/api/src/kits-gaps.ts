/** Why a block version can't be approved yet: the portal's rules (kits/rules.ts), kept the same here. */
import {
  lostAgainst,
  sameProvider,
  type KitAuthor,
  type KitBlockBody,
  type KitCheckKind,
  type KitVersionGap,
  type KitVersionStatus,
  type StoredCheck,
  type StoredChecks,
} from "./kits-catalog.js";

interface GapVersion {
  body: KitBlockBody;
  bodyHash: string;
  checks: StoredChecks;
  author: KitAuthor | null;
  basedOnStatus: KitVersionStatus | null;
  approved?: KitBlockBody | null;
  /** Whether it was written to a check list (portal ADR 0505): then every unit of it is there. */
  listed?: boolean;
}

/** A check made on the version's text as it is now; null when there is none or it was made on an older text. */
const currentCheck = (v: GapVersion, kind: KitCheckKind): StoredCheck | null => {
  const c = v.checks[kind];
  return c && c.bodyHash === v.bodyHash ? c : null;
};

/**
 * Why a version can't be approved yet: every check made on the text as it is now, examples run, a
 * review by another provider than the author's, claims proven, security claims checked, nothing
 * copied (a base), a variant's base approved first, and every unit of its check list there.
 */
export function versionGaps(v: GapVersion): KitVersionGap[] {
  const gaps: KitVersionGap[] = [];
  if (v.approved && lostAgainst(v.body, v.approved).length) gaps.push("thinner_than_approved");
  if (v.body.examples.length > 0 || v.body.exercises.length > 0) {
    const run = currentCheck(v, "execution");
    if (!run) gaps.push("examples_not_run");
    else if (!run.passed) gaps.push("examples_failed");
  }
  const review = currentCheck(v, "review");
  if (!review) gaps.push("review_missing");
  else {
    if (v.author && review.by && sameProvider(v.author, review.by)) gaps.push("review_same_provider");
    if (!review.passed) gaps.push("review_failed");
  }
  return gaps.concat(claimGaps(v), originGaps(v));
}

/** Claims proven, security claims checked on their own. */
function claimGaps(v: GapVersion): KitVersionGap[] {
  const gaps: KitVersionGap[] = [];
  if (v.body.claims.length > 0 && !currentCheck(v, "claims")?.passed) gaps.push("claims_unproven");
  if (v.body.claims.some((c) => c.kind === "security") && !currentCheck(v, "security")?.passed)
    gaps.push("security_unchecked");
  return gaps;
}

/** Nothing copied (a base), a variant's base approved, and every unit of the check list there (portal ADR 0505). */
function originGaps(v: GapVersion): KitVersionGap[] {
  const gaps: KitVersionGap[] = [];
  if (v.basedOnStatus === null) {
    const copy = currentCheck(v, "originality");
    if (!copy) gaps.push("copy_unchecked");
    else if (!copy.passed) gaps.push("copy_found");
  }
  if (v.basedOnStatus !== null && v.basedOnStatus !== "approved") gaps.push("based_on_not_approved");
  if (v.listed && !currentCheck(v, "units")?.passed) gaps.push("units_missing");
  return gaps;
}
