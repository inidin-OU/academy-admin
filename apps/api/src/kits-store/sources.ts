/** The source register and the module catalogue. */
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";
import type { KitBlockBody, KitCheckResult, StoredChecks } from "../kits-catalog.js";
import { iso, notFound } from "./common.js";

/** Every source and every statement resting on a model's check is looked at again after this long. */
const CHECK_EVERY = "30 days";
const TRUSTS = new Set(["official", "expert", "general", "low"]);
const trustOf = (s: string | null | undefined) => (s && TRUSTS.has(s) ? s : "unknown");

function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
}

/**
 * A person lets a source into the shared register and answers for it (no check; their words are
 * kept as its basis), as the portal's approveSource does for a person: its licence stays as the
 * check found it ("unknown", facts only, until the portal's monthly check reads it). The console's
 * team member is no portal account: who it was is in the console's log, approved_by stays empty.
 */
export async function approveSource(
  sql: Sql,
  page: { url: string; title?: string | null },
  basis: string,
): Promise<string | null> {
  const host = hostOf(page.url);
  if (!host) return null;
  const [row] = await sql<{ id: string }[]>`
    insert into kit_sources (url, host, title, trust, license, use, status, approval, approved_by, approved_at, basis, rights, duties, cautions, terms_url, next_check_at, tenant_id)
    values (${page.url}, ${host}, ${page.title?.slice(0, 300) || null}, 'unknown', 'unknown', 'facts', 'ok', 'person', null, now(),
      ${basis.slice(0, 1000)}, null, '{}'::text[], null, null, now() + ${CHECK_EVERY}::interval, null)
    on conflict (url) where tenant_id is null do update set
      title = coalesce(kit_sources.title, excluded.title),
      status = case when kit_sources.status = 'changed' then 'changed' else 'ok' end,
      approval = excluded.approval, approved_by = excluded.approved_by, approved_at = now(), basis = excluded.basis,
      rights = kit_sources.rights, duties = excluded.duties, cautions = excluded.cautions, terms_url = kit_sources.terms_url, note = null
    returning id`;
  return row!.id;
}

/** Addresses used before they could be checked: kept as pending, never used, until the portal's check lets them in or deletes them. */
async function registerSources(
  sql: Sql,
  sources: readonly { url: string; title?: string | null }[],
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const s of sources) {
    const host = hostOf(s.url);
    if (!host || ids.has(s.url)) continue;
    const [row] = await sql<{ id: string }[]>`
      insert into kit_sources (url, host, title, trust, tenant_id) values (${s.url}, ${host}, ${s.title?.slice(0, 300) || null}, ${trustOf(null)}, null)
      on conflict (url) where tenant_id is null do update set title = coalesce(kit_sources.title, excluded.title)
      returning id`;
    ids.set(s.url, row!.id);
  }
  return ids;
}

/** What a claim of an approved block rests on, from its claims check: a source (its address) or a model's consensus. */
function claimBasis(
  result: KitCheckResult | undefined,
  claim: { sourceUrl?: string },
): { basis: "source" | "model"; url: string | null } | null {
  if (!result?.passed) return null;
  if (result.basis)
    return { basis: result.basis, url: result.basis === "source" ? (result.url ?? claim.sourceUrl ?? null) : null };
  const named = /^source (?:found by research: )?(\S+?)(?::? \(|: "|:? |$)/.exec(result.note ?? "");
  if (named?.[1] && hostOf(named[1])) return { basis: "source", url: named[1] };
  return { basis: "model", url: null };
}

async function moduleProfile(sql: Sql, blockId: string, body: KitBlockBody) {
  const [block] = await sql<{ minutes: number; labLanguage: string | null }[]>`
    select b.minutes, t.lab_language from kit_blocks b join kit_topics t on t.id = b.topic_id where b.id = ${blockId}`;
  const competencies = await sql`
    select c.key, c.title, c.level, bc.role, c.observable, c.evidence
    from kit_block_competencies bc join kit_competencies c on c.id = bc.competency_id
    where bc.block_id = ${blockId} order by c.position`;
  const requires = await sql<{ key: string; title: string }[]>`
    select distinct r.key, r.title, r.position from kit_block_competencies bc
    join kit_competency_requires q on q.competency_id = bc.competency_id join kit_competencies r on r.id = q.requires_id
    where bc.block_id = ${blockId} and r.id not in (select competency_id from kit_block_competencies where block_id = ${blockId})
    order by r.position`;
  return {
    minutes: block?.minutes ?? 0,
    competencies: [...competencies],
    requires: requires.map((r) => ({ key: r.key, title: r.title })),
    practice: {
      examples: body.examples.length,
      exercises: body.exercises.length,
      choice: body.questions.filter((q) => q.kind === "choice").length,
      scenario: body.questions.filter((q) => q.kind === "scenario").length,
      flashcards: body.flashcards.length,
      runs: !!block?.labLanguage && body.examples.length + body.exercises.length > 0,
      labLanguage: block?.labLanguage ?? null,
    },
  };
}

/** An approved base version into the catalogue: what its block teaches and what each statement rests on. */
export async function catalogVersion(sql: Sql, versionId: string): Promise<void> {
  const [v] = await sql<
    {
      id: string;
      blockId: string;
      status: string;
      variant: string;
      language: string;
      body: KitBlockBody;
      checks: StoredChecks;
      title: string;
      topicKey: string;
      tenantId: string | null;
      topicTitle: string;
      moduleTitle: string | null;
    }[]
  >`
    select v.id, v.block_id, v.status, v.variant, v.language, v.body, v.checks, b.title, kit_topic_key(t.tenant_id, t.key) as topic_key, t.tenant_id, t.title as topic_title,
      (select m.title from kit_module_blocks mb join kit_modules m on m.id = mb.module_id where mb.block_id = b.id order by m.position limit 1) as module_title
    from kit_block_versions v join kit_blocks b on b.id = v.block_id join kit_topics t on t.id = b.topic_id
    where v.id = ${versionId}`;
  if (!v || v.status !== "approved" || v.variant !== "base" || v.tenantId !== null) return;
  const results = new Map((v.checks.claims?.results ?? []).map((r) => [r.key, r]));
  const bases = v.body.claims.map((c) => ({ c, b: claimBasis(results.get(c.key), c) }));
  const ids = await registerSources(sql, [
    ...v.body.sources.map((s) => ({ url: s.url, title: s.title })),
    ...bases.flatMap((x) => (x.b?.url ? [{ url: x.b.url }] : [])),
  ]);
  const material = v.body.sources.filter((s) => ids.has(s.url)).map((s) => ({ url: s.url, use: s.use }));
  const profile = await moduleProfile(sql, v.blockId, v.body);
  await sql.begin(async (tx) => {
    const [entry] = await tx<{ id: string }[]>`
      insert into kit_catalog (block_id, version_id, topic_key, topic_title, module_title, title, teaches, language, material, tenant_id, profile)
      values (${v.blockId}, ${v.id}, ${v.topicKey}, ${v.topicTitle}, ${v.moduleTitle}, ${v.title}, ${v.body.objectives.join("\n")}, ${v.language}, ${tx.json(material as never)}, null, ${tx.json(profile as never)})
      on conflict (block_id) do update set version_id = excluded.version_id, topic_key = excluded.topic_key, topic_title = excluded.topic_title,
        module_title = excluded.module_title, title = excluded.title, teaches = excluded.teaches, language = excluded.language, material = excluded.material,
        profile = excluded.profile, updated_at = now()
      returning id`;
    await tx`delete from kit_catalog_basis where entry_id = ${entry!.id}`;
    for (const { c, b } of bases) {
      if (!b) continue;
      const sourceId = b.url ? (ids.get(b.url) ?? null) : null;
      const basis = sourceId ? "source" : "model";
      await tx`
        insert into kit_catalog_basis (entry_id, claim_key, claim_kind, basis, source_id, checked_at, next_check_at)
        values (${entry!.id}, ${c.key}, ${c.kind}, ${basis}, ${sourceId}, now(), ${basis === "model" ? tx`now() + ${CHECK_EVERY}::interval` : null})`;
    }
  });
}

/** A person takes a source out of use; what rests on it goes to a person. */
export async function withdrawSource(sql: Sql, id: string): Promise<{ url: string } | null> {
  const [row] = await sql<
    { url: string }[]
  >`update kit_sources set status = 'withdrawn', note = 'taken out of use by a person' where id = ${id} returning url`;
  if (row)
    await sql`update kit_catalog_basis set status = 'review', note = 'a person took its source out of use: find another one' where source_id = ${id} and status = 'ok'`;
  return row ?? null;
}

/** A scout job for a topic now; refused while one works on it, and for a topic built only from its given sources. */
export async function startKitScout(sql: Sql, topicId: string, costCap: number): Promise<string> {
  const [topic] = await sql<{ sourcesOnly: boolean }[]>`select sources_only from kit_topics where id = ${topicId}`;
  if (!topic) throw notFound("topic");
  if (topic.sourcesOnly) throw new AuthError(409, "kit_sources_only", "the topic is built only from its given sources");
  const [busy] =
    await sql`select 1 from kit_jobs where topic_id = ${topicId} and kind = 'scout' and status in ('queued', 'running', 'waiting')`;
  if (busy) throw new AuthError(409, "kit_job_running", "the source agent scouts this topic already");
  const [job] = await sql<{ id: string }[]>`
    insert into kit_jobs (topic_id, kind, stage, state, cost_cap_eur, stepwise, created_by) values (${topicId}, 'scout', 'scout', '{}'::jsonb, ${costCap}, false, null) returning id`;
  return job!.id;
}

/** A source a person gives the topic to build the course from: let into the shared register on their word. */
export async function addGivenSource(
  sql: Sql,
  topicId: string,
  body: { url: string; title?: string | null; scope: "page" | "section"; basis: string },
): Promise<string | null> {
  const id = await approveSource(sql, { url: body.url, title: body.title ?? null }, body.basis);
  if (!id) return null;
  await sql`
    insert into kit_topic_sources (topic_id, source_id, scope, added_by) values (${topicId}, ${id}, ${body.scope}, null)
    on conflict (topic_id, source_id) do update set scope = excluded.scope, root_id = null, added_by = excluded.added_by, added_at = now()`;
  return id;
}

/** Takes a given source off the topic, with the pages found below it; they stay in the register. */
export async function removeGivenSource(sql: Sql, topicId: string, sourceId: string): Promise<boolean> {
  const gone =
    await sql`delete from kit_topic_sources where topic_id = ${topicId} and (source_id = ${sourceId} or root_id = ${sourceId})`;
  return gone.count > 0;
}

interface SourceRow {
  id: string;
  url: string;
  host: string;
  title: string | null;
  summary: string | null;
  trust: string;
  license: string;
  use: string;
  status: string;
  approval: string | null;
  approvedBy: string | null;
  approvedAt: Date | null;
  basis: string | null;
  rights: string | null;
  duties: string[];
  cautions: string | null;
  termsUrl: string | null;
  note: string | null;
  checkedAt: Date | null;
  changedAt: Date | null;
  nextCheckAt: Date;
  questions?: string[];
  statements?: number;
  /** A file of the platform's (portal ADR 0404): what it is, as its uploader declared, and whether its text is kept. */
  kind?: "web" | "file";
  origin?: string;
  fileName?: string | null;
  fileBytes?: number | null;
  declaration?: string | null;
  licenceProof?: string | null;
  textKept?: boolean;
  textExpiresAt?: Date | null;
}
const sourceView = (s: SourceRow) => ({
  ...s,
  approvedAt: iso(s.approvedAt),
  checkedAt: iso(s.checkedAt),
  changedAt: iso(s.changedAt),
  nextCheckAt: s.nextCheckAt.toISOString(),
  ...(s.textExpiresAt !== undefined ? { textExpiresAt: iso(s.textExpiresAt ?? null) } : {}),
});

/** The shared register (a console view; the portal shows it per topic): newest checks first, at most 500. */
export async function registerView(sql: Sql, status: string | null) {
  const rows = await sql<SourceRow[]>`
    select s.id, s.url, s.host, s.title, s.summary, s.trust, s.license, s.use, s.status, s.approval, a.name as approved_by, s.approved_at, s.basis, s.rights, s.duties,
      s.cautions, s.terms_url, s.note, s.checked_at, s.changed_at, s.next_check_at,
      (select count(*)::int from kit_catalog_basis b where b.source_id = s.id) as statements,
      s.kind, s.origin, s.file_name, s.file_bytes::float8 as file_bytes, s.declaration, s.licence_proof,
      exists (select 1 from kit_source_texts t where t.source_id = s.id) as text_kept,
      (select t.expires_at from kit_source_texts t where t.source_id = s.id) as text_expires_at
    from kit_sources s left join accounts a on a.id = s.approved_by
    where s.tenant_id is null and ${status ? sql`s.status = ${status}` : sql`true`}
    order by s.created_at desc limit 500`;
  const [counts] = await sql<{ ok: number; pending: number; changed: number; withdrawn: number; gone: number }[]>`
    select count(*) filter (where status = 'ok')::int as ok, count(*) filter (where status = 'pending')::int as pending, count(*) filter (where status = 'changed')::int as changed,
      count(*) filter (where status = 'withdrawn')::int as withdrawn, count(*) filter (where status = 'gone')::int as gone
    from kit_sources where tenant_id is null`;
  return { sources: rows.map(sourceView), counts: counts! };
}

/** The pages a person gave the topic, with how many pages under each were read. */
function givenPages(sql: Sql, topicId: string) {
  return sql<
    {
      sourceId: string;
      url: string;
      title: string | null;
      scope: "page" | "section";
      status: string;
      addedBy: string | null;
      addedAt: Date;
      pages: number;
    }[]
  >`
    select ts.source_id, s.url, s.title, ts.scope, s.status, a.name as added_by, ts.added_at,
      (select count(*)::int from kit_topic_sources c where c.topic_id = ts.topic_id and c.root_id = ts.source_id) as pages
    from kit_topic_sources ts join kit_sources s on s.id = ts.source_id left join accounts a on a.id = ts.added_by
    where ts.topic_id = ${topicId} and ts.root_id is null order by ts.added_at`;
}

/** The sources a topic used (its research and its approved blocks) and its catalogue entries. */
export async function topicSources(sql: Sql, topicId: string) {
  const [topic] = await sql<
    { key: string; sourcesOnly: boolean; scoutedAt: Date | null }[]
  >`select kit_topic_key(tenant_id, key) as key, sources_only, scouted_at from kit_topics where id = ${topicId}`;
  if (!topic) return { given: [], sourcesOnly: false, scoutedAt: null, sources: [], catalog: [] };
  const key = topic.key;
  const sources = await sql<SourceRow[]>`
    select s.id, s.url, s.host, s.title, s.summary, s.trust, s.license, s.use, s.status, s.approval, a.name as approved_by, s.approved_at, s.basis, s.rights, s.duties, s.cautions, s.terms_url, s.note,
      s.checked_at, s.changed_at, s.next_check_at,
      coalesce((select array_agg(q.question order by q.created_at) from kit_source_questions q where q.source_id = s.id and q.topic_key = ${key}), '{}') as questions,
      (select count(*)::int from kit_catalog_basis b join kit_catalog c on c.id = b.entry_id where b.source_id = s.id and c.topic_key = ${key}) as statements
    from kit_sources s left join accounts a on a.id = s.approved_by
    where exists (select 1 from kit_source_questions q where q.source_id = s.id and q.topic_key = ${key})
       or exists (select 1 from kit_topic_sources g where g.source_id = s.id and g.topic_id = ${topicId})
       or exists (select 1 from kit_catalog_basis b join kit_catalog c on c.id = b.entry_id where b.source_id = s.id and c.topic_key = ${key})
       or exists (select 1 from kit_catalog c, jsonb_array_elements(c.material) m where c.topic_key = ${key} and m->>'url' = s.url)
    order by (s.status = 'ok'), s.host, s.url
    limit 500`;
  const entries = await sql<
    {
      id: string;
      blockKey: string | null;
      versionId: string | null;
      topicKey: string;
      topicTitle: string;
      moduleTitle: string | null;
      title: string;
      teaches: string;
      language: string;
      material: { url: string; use: string }[];
      body: KitBlockBody | null;
      profile: unknown;
      updatedAt: Date;
    }[]
  >`
    select c.id, b.key as block_key, c.version_id, c.topic_key, c.topic_title, c.module_title, c.title, c.teaches, c.language, c.material, v.body, c.profile, c.updated_at
    from kit_catalog c left join kit_blocks b on b.id = c.block_id left join kit_block_versions v on v.id = c.version_id
    where c.topic_key = ${key}
    order by c.module_title nulls last, c.title`;
  const basis = entries.length
    ? await sql<
        {
          entryId: string;
          claimKey: string;
          claimKind: string;
          basis: "source" | "model";
          url: string | null;
          status: "ok" | "review";
          note: string | null;
          checkedAt: Date | null;
          nextCheckAt: Date | null;
        }[]
      >`
        select b.entry_id, b.claim_key, b.claim_kind, b.basis, s.url, b.status, b.note, b.checked_at, b.next_check_at
        from kit_catalog_basis b left join kit_sources s on s.id = b.source_id
        where b.entry_id = any(${entries.map((e) => e.id)}::uuid[]) order by b.claim_key`
    : [];
  const allows = new Map<string, string>();
  const urls = [...new Set(entries.flatMap((e) => e.material.map((m) => m.url)))];
  if (urls.length)
    for (const r of await sql<
      { url: string; use: string; checkedAt: Date | null }[]
    >`select url, use, checked_at from kit_sources where url = any(${urls}::text[]) and tenant_id is null`)
      if (r.checkedAt) allows.set(r.url, r.use);
  const given = await givenPages(sql, topicId);
  return {
    given: given.map((g) => ({ ...g, addedAt: g.addedAt.toISOString() })),
    sourcesOnly: topic.sourcesOnly,
    scoutedAt: iso(topic.scoutedAt),
    sources: sources.map(sourceView),
    catalog: entries.map((e) => ({
      id: e.id,
      blockKey: e.blockKey,
      versionId: e.versionId,
      topicKey: e.topicKey,
      topicTitle: e.topicTitle,
      moduleTitle: e.moduleTitle,
      title: e.title,
      teaches: e.teaches,
      language: e.language,
      material: e.material.map((m) => ({ ...m, allows: allows.get(m.url) ?? null })),
      profile: e.profile,
      basis: basis
        .filter((b) => b.entryId === e.id)
        .map((b) => ({
          claimKey: b.claimKey,
          claimKind: b.claimKind,
          sentence: e.body?.claims.find((c) => c.key === b.claimKey)?.sentence ?? null,
          basis: b.basis,
          url: b.url,
          status: b.status,
          note: b.note,
          checkedAt: iso(b.checkedAt),
          nextCheckAt: iso(b.nextCheckAt),
        })),
      updatedAt: e.updatedAt.toISOString(),
    })),
  };
}
