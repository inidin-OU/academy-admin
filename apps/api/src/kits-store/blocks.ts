/** Blocks and their versions: drafts, checks, approval. */
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import {
  bodyHash,
  type KitAuthor,
  type KitBlockBody,
  type KitBlockRole,
  type KitCheckKind,
  type KitLanguage,
  type KitVariant,
  type KitVersionStatus,
  lostAgainst,
  type StoredCheck,
  type StoredChecks,
} from "../kits-catalog.js";
import { versionGaps } from "../kits-gaps.js";
import { unitTable } from "../kits-units.js";
import { invalid, iso, notFound } from "./common.js";
import { competencyIds } from "./graph.js";
import { catalogVersion } from "./sources.js";
import { topicOf } from "./topics.js";
import { warnIgnored } from "../ignored.js";

interface VersionRow {
  id: string;
  blockId: string;
  blockKey: string;
  topicId: string;
  contentVersion: number;
  runtimeVersion: string | null;
  language: KitLanguage;
  variant: KitVariant;
  basedOn: string | null;
  basedOnStatus: KitVersionStatus | null;
  status: KitVersionStatus;
  author: KitAuthor | null;
  body: KitBlockBody;
  bodyHash: string;
  checks: StoredChecks;
  approvedAt: Date | null;
  approvedByName: string | null;
  blockedAt: Date | null;
  blockedReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  usedBy: number;
  /** The approved version of the same block, language and variant it would replace (portal ADR 0406). */
  approvedBody: KitBlockBody | null;
  thinnerAccepted: string | null;
  approvalSources: { url: string; hash: string | null }[] | null;
  /** Written to a check list (portal ADR 0505). */
  listed: boolean;
}

const versionRows = (sql: Sql, where: { id: string } | { blockIds: string[] }) => sql<VersionRow[]>`
  select v.id, v.block_id, b.key as block_key, b.topic_id, v.content_version, v.runtime_version, v.language, v.variant, v.based_on,
         base.status as based_on_status, v.status, v.author, v.body, v.body_hash, v.checks, v.approved_at, a.name as approved_by_name,
         v.blocked_at, v.blocked_reason, v.created_at, v.updated_at,
         (select count(distinct i.composition_id)::int from kit_composition_items i where i.block_version_id = v.id) as used_by,
         (select p.body from kit_block_versions p where p.block_id = v.block_id and p.language = v.language and p.variant = v.variant
            and p.status = 'approved' and p.id <> v.id order by p.content_version desc, p.approved_at desc limit 1) as approved_body,
         v.thinner_accepted, v.approval_sources, v.checklist is not null as listed
  from kit_block_versions v
  join kit_blocks b on b.id = v.block_id
  left join kit_block_versions base on base.id = v.based_on
  left join accounts a on a.id = v.approved_by
  where ${"id" in where ? sql`v.id = ${where.id}` : sql`v.block_id = any(${where.blockIds}::uuid[])`}
  order by v.content_version desc, (v.variant = 'base') desc, v.variant, v.language`;

const gapsOf = (v: VersionRow) => versionGaps({ ...v, approved: v.approvedBody });

const versionSummary = (v: VersionRow) => ({
  id: v.id,
  contentVersion: v.contentVersion,
  runtimeVersion: v.runtimeVersion,
  language: v.language,
  variant: v.variant,
  basedOn: v.basedOn,
  status: v.status,
  gaps: v.status === "draft" ? gapsOf(v) : [],
  usedBy: v.usedBy,
  createdAt: v.createdAt.toISOString(),
  approvedAt: iso(v.approvedAt),
});

export async function versionView(sql: Sql, id: string) {
  const [v] = await versionRows(sql, { id });
  if (!v) throw notFound("block version");
  const checks: Partial<Record<KitCheckKind, object>> = {};
  for (const [kind, c] of Object.entries(v.checks) as [KitCheckKind, StoredCheck][]) {
    checks[kind] = {
      at: c.at,
      current: c.bodyHash === v.bodyHash,
      by: c.by,
      passed: c.passed,
      notes: c.notes,
      results: c.results,
    };
  }
  return {
    ...versionSummary(v),
    blockId: v.blockId,
    blockKey: v.blockKey,
    topicId: v.topicId,
    author: v.author,
    body: v.body,
    checks,
    approvedBy: v.approvedByName,
    blockedAt: iso(v.blockedAt),
    blockedReason: v.blockedReason,
    updatedAt: v.updatedAt.toISOString(),
    lostAgainstApproved: v.status === "draft" && v.approvedBody ? lostAgainst(v.body, v.approvedBody) : [],
    thinnerAccepted: v.thinnerAccepted,
    approvalSources: v.approvalSources,
    units: await unitTable(sql, id, v.checks.units),
  };
}

interface BlockRow {
  id: string;
  key: string;
  title: string;
  minutes: number;
  brief: string;
  competencies: { key: string; role: KitBlockRole }[];
}

export const blockRows = (sql: Sql, topicId: string, key?: string) => sql<BlockRow[]>`
  select b.id, b.key, b.title, b.minutes, b.brief,
         coalesce((select jsonb_agg(jsonb_build_object('key', c.key, 'role', bc.role) order by c.position)
                    from kit_block_competencies bc join kit_competencies c on c.id = bc.competency_id where bc.block_id = b.id), '[]') as competencies
  from kit_blocks b where b.topic_id = ${topicId} and ${key ? sql`b.key = ${key}` : sql`true`}
  order by b.key`;

export async function blockViews(sql: Sql, blocks: BlockRow[]) {
  const versions = await versionRows(sql, { blockIds: blocks.map((b) => b.id) });
  return blocks.map((b) => ({ ...b, versions: versions.filter((v) => v.blockId === b.id).map(versionSummary) }));
}

export async function blockView(sql: Sql, topicId: string, key: string) {
  const [b] = await blockRows(sql, topicId, key);
  if (!b) throw notFound("block");
  return (await blockViews(sql, [b]))[0]!;
}

export async function saveBlock(
  sql: Sql,
  topicId: string,
  key: string,
  body: { title: string; minutes: number; brief: string; competencies: { key: string; role: KitBlockRole }[] },
): Promise<void> {
  await topicOf(sql, topicId);
  const keys = body.competencies.map((c) => c.key);
  if (new Set(keys).size !== keys.length) throw invalid("competencies: give each competency once");
  const ids = await competencyIds(sql, topicId, keys);
  await sql.begin(async (tx) => {
    const [b] = await tx<{ id: string }[]>`
      insert into kit_blocks (topic_id, key, title, minutes, brief) values (${topicId}, ${key}, ${body.title}, ${body.minutes}, ${body.brief})
      on conflict (topic_id, key) do update set title = excluded.title, minutes = excluded.minutes, brief = excluded.brief, updated_at = now()
      returning id`;
    await tx`delete from kit_block_competencies where block_id = ${b!.id}`;
    for (const c of body.competencies)
      await tx`insert into kit_block_competencies (block_id, competency_id, role) values (${b!.id}, ${ids.get(c.key)!}, ${c.role})`;
    await tx`update kit_topics set updated_at = now() where id = ${topicId}`;
  });
}

/**
 * A new version of a block: a base version gets the next content version for the topic's current
 * runtime; a variant takes its base's content version and runtime and gets its own checks.
 */
export async function createVersion(
  sql: Sql,
  topicId: string,
  blockKey: string,
  body: {
    variant: KitVariant;
    basedOn?: string;
    language?: KitLanguage;
    runtimeVersion?: string | null;
    author: KitAuthor | null;
    body: KitBlockBody;
  },
): Promise<string> {
  const topic = await topicOf(sql, topicId);
  const [block] = await blockRows(sql, topicId, blockKey);
  if (!block) throw notFound("block");
  let contentVersion: number;
  let runtimeVersion: string | null;
  let language: KitLanguage;
  if (body.variant === "base") {
    if (body.basedOn) throw invalid("basedOn: a base version is based on nothing");
    const [last] = await sql<
      { max: number | null }[]
    >`select max(content_version)::int as max from kit_block_versions where block_id = ${block.id}`;
    contentVersion = (last?.max ?? 0) + 1;
    runtimeVersion = body.runtimeVersion === undefined ? topic.runtimeVersion : body.runtimeVersion;
    language = body.language ?? topic.language;
  } else {
    if (!body.basedOn) throw invalid("basedOn: a variant needs its base version");
    const [base] = await sql<
      {
        contentVersion: number;
        runtimeVersion: string | null;
        language: KitLanguage;
        variant: KitVariant;
        blockId: string;
        status: KitVersionStatus;
      }[]
    >`
      select content_version, runtime_version, language, variant, block_id, status from kit_block_versions where id = ${body.basedOn}`;
    if (!base || base.blockId !== block.id || base.variant !== "base")
      throw invalid("basedOn: a base version of this block");
    if (base.status === "blocked") throw new AuthError(409, "kit_version_blocked", "the base version is blocked");
    contentVersion = base.contentVersion;
    runtimeVersion = base.runtimeVersion;
    language = body.language ?? base.language;
    if (body.variant === "translation" && language === base.language)
      throw invalid("language: a translation is in another language than its base");
  }
  const [taken] = await sql`
    select 1 from kit_block_versions where block_id = ${block.id} and content_version = ${contentVersion} and variant = ${body.variant} and language = ${language}`;
  if (taken) throw new AuthError(409, "kit_version_exists", "this variant exists already: change its draft instead");
  const [row] = await sql<{ id: string }[]>`
    insert into kit_block_versions (block_id, content_version, runtime_version, language, variant, based_on, author, body, body_hash, created_by)
    values (${block.id}, ${contentVersion}, ${runtimeVersion}, ${language}, ${body.variant}, ${body.basedOn ?? null},
            ${body.author ? sql.json(body.author) : null}, ${sql.json(body.body as never)}, ${bodyHash(body.body)}, null)
    returning id`;
  return row!.id;
}

async function draftOf(sql: Sql, id: string): Promise<VersionRow> {
  const [v] = await versionRows(sql, { id });
  if (!v) throw notFound("block version");
  if (v.status !== "draft")
    throw new AuthError(409, "kit_version_fixed", `the version is ${v.status}: make a new one instead`);
  return v;
}

/** A draft's new text; its checks stay but count only for the text they were made on. */
export async function updateVersion(
  sql: Sql,
  id: string,
  body: { author?: KitAuthor | null; body: KitBlockBody },
): Promise<void> {
  const v = await draftOf(sql, id);
  const author = body.author === undefined ? v.author : body.author;
  await sql`
    update kit_block_versions set body = ${sql.json(body.body as never)}, body_hash = ${bodyHash(body.body)}, author = ${author ? sql.json(author) : null}, updated_at = now()
    where id = ${id}`;
}

export async function deleteVersion(sql: Sql, id: string): Promise<void> {
  await draftOf(sql, id);
  const [variant] = await sql`select 1 from kit_block_versions where based_on = ${id}`;
  if (variant)
    throw new AuthError(409, "kit_version_has_variants", "variants are based on this draft: delete them first");
  await sql`delete from kit_block_versions where id = ${id}`;
}

/**
 * A reviewer's judgement of a draft's claims the factory couldn't prove (portal ADR 0414): a
 * confirmed claim passes (on the address the person gives, else on their word, which the monthly
 * check treats like a model's), a wrong one stays failed with why. Only on the claims check made on
 * the text as it is; a claim already proven isn't judged again.
 */
export async function judgeClaims(
  sql: Sql,
  id: string,
  verdicts: { key: string; verdict: "confirmed" | "wrong"; note: string; url?: string }[],
): Promise<void> {
  const v = await draftOf(sql, id);
  const check = v.checks.claims;
  if (!check || check.bodyHash !== v.bodyHash)
    throw new AuthError(
      409,
      "kit_claims_unchecked",
      "the claims check hasn't run on this text: start a check of the block first",
    );
  const claims = new Map(v.body.claims.map((c) => [c.key, c]));
  const results = new Map(check.results.map((r) => [r.key, r]));
  for (const j of verdicts) {
    const claim = claims.get(j.key);
    if (!claim) throw invalid(`verdicts: the block has no claim ${j.key}`);
    if (results.get(j.key)?.passed) throw invalid(`verdicts: claim ${j.key} is proven already`);
    if (j.verdict === "confirmed" && claim.kind === "law" && !j.url)
      throw invalid(`url: a statement about the law needs the source it rests on (claim ${j.key})`);
    results.set(
      j.key,
      j.verdict === "confirmed"
        ? {
            key: j.key,
            passed: true,
            note: `confirmed by a person${j.url ? ` against ${j.url}` : ""}: ${j.note}`.slice(0, 600),
            ...(j.url ? { basis: "source" as const, url: j.url } : {}),
          }
        : { key: j.key, passed: false, note: `wrong, says a person: ${j.note}`.slice(0, 600) },
    );
  }
  const list = v.body.claims.map((c) => results.get(c.key) ?? { key: c.key, passed: false, note: "not checked" });
  const open = list.filter((r) => !r.passed).length;
  const next: StoredCheck = {
    at: new Date().toISOString(),
    bodyHash: v.bodyHash,
    by: check.by,
    passed: open === 0,
    notes: `${list.length - open} of ${list.length} proven; ${verdicts.length} judged by a person in the console`,
    results: list,
  };
  const [judged] = await sql`
    update kit_block_versions set checks = jsonb_set(checks, '{claims}', ${sql.json(next as never)}::jsonb), updated_at = now()
    where id = ${id} and status = 'draft' and body_hash = ${v.bodyHash} returning id`;
  // Changed or approved meanwhile: said, never a success without effect.
  if (!judged) throw versionChanged();
}

/** The draft changed (or was approved or deleted) between reading it and writing to it. */
const versionChanged = () =>
  new AuthError(
    409,
    "kit_version_changed",
    "the draft changed meanwhile: open it again and look at its text as it is now",
  );

/** Approves a draft whose checks are all made on its text and passed; else says what is missing. */
export async function approveVersion(sql: Sql, id: string, acceptThinner?: string): Promise<void> {
  const v = await draftOf(sql, id);
  // Never worse than approved (portal ADR 0406): a thinner version only when a person takes it knowingly, saying why.
  const gaps = gapsOf(v).filter((g) => !(g === "thinner_than_approved" && acceptThinner));
  if (gaps.length > 0)
    throw new AuthError(409, "kit_version_gaps", `not ready: ${gaps.join(", ")}`, {
      gaps,
      lost: v.approvedBody ? lostAgainst(v.body, v.approvedBody) : [],
    });
  const thinner = v.approvedBody && lostAgainst(v.body, v.approvedBody).length ? (acceptThinner ?? null) : null;
  // What it rested on now, with each source's content hash.
  const urls = [...new Set(v.body.sources.map((x) => x.url))];
  const hashes = urls.length
    ? new Map(
        (
          await sql<
            { url: string; hash: string | null }[]
          >`select url, content_hash as hash from kit_sources where url = any(${urls}::text[])`
        ).map((r) => [r.url, r.hash]),
      )
    : new Map<string, string | null>();
  const seen = urls.map((url) => ({ url, hash: hashes.get(url) ?? null }));
  // Only the text that was checked: a change by someone else in between leaves the draft as it is.
  const [approved] = await sql`
    update kit_block_versions set status = 'approved', approved_by = null, approved_at = now(), updated_at = now(),
      thinner_accepted = ${thinner}, approval_sources = ${sql.json(seen as never)}
    where id = ${id} and status = 'draft' and body_hash = ${v.bodyHash} returning id`;
  if (!approved) throw versionChanged();
  // Into the module catalogue; the portal's register upkeep catches up on what fails here.
  await catalogVersion(sql, id).catch(
    warnIgnored(
      "kits.catalog-version",
      "a version couldn't go into the module catalogue: the register's upkeep catches up",
    ),
  );
}

/**
 * Blocks a version for a critical mistake: it can't be pinned again, and the compositions using it
 * show it as blocked. Its variants are blocked with it. Returns the compositions concerned.
 */
export async function blockVersion(sql: Sql, id: string, reason: string): Promise<{ compositions: string[] }> {
  const [v] = await versionRows(sql, { id });
  if (!v) throw notFound("block version");
  if (v.status === "blocked") throw new AuthError(409, "kit_version_blocked", "the version is blocked already");
  const blocked = await sql<{ id: string }[]>`
    update kit_block_versions set status = 'blocked', blocked_by = null, blocked_at = now(), blocked_reason = ${reason}, updated_at = now()
    where (id = ${id} or based_on = ${id}) and status <> 'blocked'
    returning id`;
  const compositions = await sql<{ id: string }[]>`
    select distinct composition_id as id from kit_composition_items where block_version_id = any(${blocked.map((r) => r.id)}::uuid[]) order by 1`;
  return { compositions: compositions.map((c) => c.id) };
}
