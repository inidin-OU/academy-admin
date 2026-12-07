/**
 * Organisations' own mascots (the portal's ADR 0370, its tables tenant_mascot and
 * tenant_mascot_files, migration 0413), as the platform sees them. An organisation's global
 * administrators upload their set in the portal; the platform's team reads it here only to check
 * it, and the platform's administrators may block it, whole or one slot or speech loop, with a
 * reason (the portal's ADR 0375, tenant_mascot_blocks, migration 0416). The platform never removes
 * or changes an organisation's set: nothing here writes to tenant_mascot, tenant_mascot_files or
 * the organisation's choice. Only the platform lifts a block; the history of blocks and lifts stays.
 *
 * The console's core role reads every organisation's rows (its read policies, deploy/database-role.sql; no BYPASSRLS since portal ADR 0442);
 * these routes read the two mascot tables and the blocks, the organisation's name and choice, its
 * plan and the name of who confirmed the rights.
 *
 * A block tells the organisation by the two ways the console already uses for measures on an
 * organisation's content: an `operator.mascot_blocked` entry in its audit trail (with the reason),
 * and a statement of reasons (DSA Art. 17, action "visibility restricted", item kind
 * "organisation_mascot", the block as its item) in the portal's statements_of_reasons, which the
 * portal's minute sweep mails to the organisation's global administrators in their language, with
 * the link to ask for a review. A lift is `operator.mascot_unblocked`, and the portal's sweep mails
 * it with the note. The portal reads the set again within half a minute (its cache).
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import { effectivePlans } from "./billing.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { FILE_NAME } from "./mascot.js";
import { isSpeechVariant, SLOTS, slotSpec } from "./mascot-slots.js";
import { orgAudit } from "./org-audit.js";

/** A set as the portal stores it (the portal's mascot/own-set.ts): what is read and changed here. */
interface Still {
  alt: Record<string, string>;
  files: Record<string, string>;
  png?: Record<string, string>;
}
interface Loop {
  variant: string;
  durationMs?: number;
  frames: { ms: number; mouth: number }[];
  files: Record<string, { webm: string; sprite: string; columns: number; rows: number }>;
}
interface Manifest {
  stillScale?: number;
  stills: Record<string, Still>;
  speech: Loop[];
  persona?: { about: Record<string, string> };
  files: { path: string; sha256: string; bytes: number }[];
  draft?: { slots: string[]; speech: string[] };
}
interface Row {
  tenantId: string;
  name: string;
  spokenName: string;
  manifest: Manifest | null;
  version: string | null;
  pendingManifest: Manifest | null;
  pendingVersion: string | null;
  rightsAt: Date | null;
  rightsName: string | null;
  updatedAt: Date;
}

const Id = z.object({ id: z.uuid() });
const SLOT = /^[a-z][a-z0-9.-]{0,60}$/;
const VERSION = /^[a-z0-9]{1,24}$/;
/** Why a set or a part of it is blocked: the statement of reasons' facts, ground and provision (DSA Art. 17(3)). */
export const Block = z
  .object({
    part: z
      .enum(["set", "slot", "speech"])
      .describe("set: the whole mascot; slot: one picture; speech: one speech loop"),
    key: z.string().trim().max(61).optional().describe("The slot or the speech loop; not for the whole set"),
    reason: z
      .string()
      .trim()
      .min(10)
      .max(3000)
      .describe(
        "What the pictures or texts show and why they are blocked: the facts, for the organisation's statement of reasons",
      ),
    ground: z.enum(["law", "terms"]).describe("law: illegal content; terms: a breach of the terms of use"),
    rule: z.string().trim().min(3).max(500).describe("The provision of law or the clause of the terms it rests on"),
  })
  .strict();
/** Why a block ends: a short note the organisation reads. */
export const Lift = z
  .object({ note: z.string().trim().min(3).max(2000).describe("Why the block ends, for the organisation") })
  .strict();
/** What a block covers: the whole set, one slot, or one speech loop. */
export type BlockPart = { part: "set" } | { part: "slot"; key: string } | { part: "speech"; key: string };

interface BlockRow {
  id: string;
  part: "set" | "slot" | "speech";
  key: string;
  name: string;
  version: string | null;
  facts: string;
  ground: "law" | "terms";
  rule: string;
  blockedBy: string;
  blockedAt: Date;
  liftedBy: string | null;
  liftedAt: Date | null;
  liftNote: string | null;
  liftNotifiedAt: Date | null;
  ref: string | null;
}

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);

/** A still's picture for a thumbnail: its smallest size of at least 128 pixels, else its largest. */
function thumbnail(s: Still): string | null {
  const sizes = Object.entries(s.files ?? {}).sort(([a], [b]) => Number(a) - Number(b));
  return (sizes.find(([size]) => Number(size) >= 128) ?? sizes[sizes.length - 1])?.[1] ?? null;
}

async function ready(sql: Sql) {
  const [r] = await sql<{ ok: boolean }[]>`
    select to_regclass('public.tenant_mascot') is not null and to_regclass('public.tenant_mascot_files') is not null
      and to_regclass('public.statements_of_reasons') is not null and to_regclass('public.tenant_mascot_blocks') is not null as ok`;
  if (!r?.ok)
    throw new AuthError(
      409,
      "portal_outdated",
      "update the portal first: it keeps organisations' own mascots and their blocks (its migrations 0413 and 0416)",
    );
}

/** Whether each organisation's plan includes its own mascot (the portal's planIncludes). */
async function withFeature(sql: Sql, tenantIds: string[]): Promise<Map<string, boolean>> {
  const plans = await effectivePlans(sql, tenantIds);
  const keys = [...new Set([...plans.values()].map((p) => p.key))];
  const rows = keys.length
    ? await sql<
        { key: string; features: string[] }[]
      >`select key, features from pricing_plans where key = any(${keys}::text[])`
    : [];
  const byKey = new Map(rows.map((r) => [r.key, r.features.includes("own_mascot")]));
  return new Map(tenantIds.map((id) => [id, byKey.get(plans.get(id)!.key) ?? false]));
}

const SET = (sql: Sql) => sql`
  select m.tenant_id, m.name, m.spoken_name, m.manifest, m.version, m.pending_manifest, m.pending_version, m.rights_at, u.name as rights_name, m.updated_at
  from tenant_mascot m left join users u on u.id = m.rights_by`;

/** The organisations that chose their own mascot or have a set: no pictures, no texts. */
async function list(sql: Sql) {
  const rows = await sql<
    {
      id: string;
      organisation: string;
      choice: string;
      hasSet: boolean;
      name: string | null;
      version: string | null;
      draft: boolean;
      files: number;
      bytes: number;
      updatedAt: Date | null;
      rightsAt: Date | null;
      rightsName: string | null;
      setBlocked: boolean;
      partsBlocked: number;
    }[]
  >`
    select t.id, t.name as organisation, t.mascot as choice, m.tenant_id is not null as has_set, m.name, m.version, m.pending_version is not null as draft,
      coalesce(f.files, 0)::int as files, coalesce(f.bytes, 0)::int as bytes, m.updated_at, m.rights_at, u.name as rights_name,
      coalesce(b.set_blocked, false) as set_blocked, coalesce(b.parts, 0)::int as parts_blocked
    from tenants t
      left join tenant_mascot m on m.tenant_id = t.id
      left join users u on u.id = m.rights_by
      left join lateral (select count(*) as files, sum(byte_size) as bytes from tenant_mascot_files x where x.tenant_id = m.tenant_id and x.version = m.version) f on true
      left join lateral (select bool_or(x.part = 'set') as set_blocked, count(*) filter (where x.part <> 'set') as parts
        from tenant_mascot_blocks x where x.tenant_id = t.id and x.lifted_at is null) b on true
    where t.mascot = 'own' or m.tenant_id is not null or exists (select 1 from tenant_mascot_blocks x where x.tenant_id = t.id)
    order by m.updated_at desc nulls last, t.name
    limit 500`;
  const feature = await withFeature(
    sql,
    rows.map((r) => r.id),
  );
  return {
    organisations: rows.map((r) => {
      const has = feature.get(r.id) ?? false;
      return {
        id: r.id,
        organisation: r.organisation,
        choice: r.choice,
        feature: has,
        // What its people see: its own set only with the choice, the plan's function, a live set and no block on the set.
        shown:
          r.choice === "neutral"
            ? "neutral"
            : r.choice === "own" && has && r.version && !r.setBlocked
              ? "own"
              : "operator",
        blocked: { set: r.setBlocked, parts: r.partsBlocked },
        set: r.hasSet
          ? {
              name: r.name!,
              version: r.version,
              draft: r.draft,
              files: r.files,
              bytes: r.bytes,
              updatedAt: iso(r.updatedAt),
              rights: r.rightsAt ? { name: r.rightsName, at: iso(r.rightsAt)! } : null,
            }
          : null,
      };
    }),
  };
}

/** The set's names, rights and the draft being built, as the detail shows them (null: no set). */
function setView(r: Row | undefined) {
  return r
    ? {
        name: r.name,
        spokenName: r.spokenName,
        updatedAt: iso(r.updatedAt),
        rights: r.rightsAt ? { name: r.rightsName, at: iso(r.rightsAt)! } : null,
        draft:
          r.pendingManifest && r.pendingVersion
            ? {
                version: r.pendingVersion,
                slots: r.pendingManifest.draft?.slots ?? [],
                speech: r.pendingManifest.draft?.speech ?? [],
              }
            : null,
      }
    : null;
}

/** The live set's slots with a thumbnail each, its speech loops and About texts, with the block of each part. */
function liveView(
  live: { manifest: Manifest; version: string },
  files: { byteSize: number }[],
  groupOf: (slot: string) => string,
  blockOf: (part: "slot" | "speech", key: string) => string | null,
) {
  return {
    version: live.version,
    files: files.length,
    bytes: files.reduce((s, f) => s + f.byteSize, 0),
    slots: Object.entries(live.manifest.stills ?? {})
      .map(([slot, s]) => ({
        slot,
        group: groupOf(slot),
        thumbnail: thumbnail(s),
        alt: s.alt ?? {},
        block: blockOf("slot", slot),
      }))
      .sort((a, b) => a.slot.localeCompare(b.slot)),
    speech: (live.manifest.speech ?? []).map((v) => {
      const [, f] = Object.entries(v.files ?? {}).sort(([a], [b]) => Number(b) - Number(a))[0] ?? [];
      return {
        variant: v.variant,
        webm: f?.webm ?? null,
        sprite: f?.sprite ?? null,
        frames: v.frames?.length ?? 0,
        block: blockOf("speech", v.variant),
      };
    }),
    about: live.manifest.persona?.about ?? {},
  };
}

/** One organisation's live set: its slots with a thumbnail each, its speech loops, its About texts and names. */
async function detail(sql: Sql, tenantId: string) {
  const [t] = await sql<
    { id: string; name: string; choice: string }[]
  >`select id, name, mascot as choice from tenants where id = ${tenantId}`;
  if (!t) throw new AuthError(404, "not_found", "no such organisation");
  const [r] = await sql<Row[]>`${SET(sql)} where m.tenant_id = ${tenantId}`;
  const has = (await withFeature(sql, [tenantId])).get(tenantId) ?? false;
  const live = r?.manifest && r.version ? { manifest: r.manifest, version: r.version } : null;
  const files = live
    ? await sql<{ name: string; contentType: string; byteSize: number }[]>`
    select name, content_type, byte_size from tenant_mascot_files where tenant_id = ${tenantId} and version = ${live.version} order by name`
    : [];
  const groupOf = (slot: string) => slotSpec(slot)?.group ?? "other";
  const blocks = (
    await sql<BlockRow[]>`
    select b.id, b.part, b.key, b.name, b.version, b.facts, b.ground, b.rule, b.blocked_by, b.blocked_at, b.lifted_by, b.lifted_at, b.lift_note, b.lift_notified_at, s.ref
    from tenant_mascot_blocks b left join statements_of_reasons s on s.id = b.statement_id
    where b.tenant_id = ${tenantId} order by b.blocked_at desc limit 200`
  ).map((b) => ({
    id: b.id,
    part: b.part,
    key: b.part === "set" ? null : b.key,
    name: b.name,
    version: b.version,
    facts: b.facts,
    ground: b.ground,
    rule: b.rule,
    statement: b.ref ? Number(b.ref) : null,
    blockedBy: b.blockedBy,
    blockedAt: iso(b.blockedAt)!,
    lifted: b.liftedAt
      ? { by: b.liftedBy, at: iso(b.liftedAt)!, note: b.liftNote, notifiedAt: iso(b.liftNotifiedAt) }
      : null,
  }));
  const inForce = blocks.filter((b) => !b.lifted);
  const setBlocked = inForce.some((b) => b.part === "set");
  const blockOf = (part: "slot" | "speech", key: string) =>
    inForce.find((b) => b.part === part && b.key === key)?.id ?? null;
  return {
    organisation: {
      id: t.id,
      name: t.name,
      choice: t.choice,
      feature: has,
      shown: t.choice === "neutral" ? "neutral" : t.choice === "own" && has && live && !setBlocked ? "own" : "operator",
    },
    set: setView(r),
    live: live ? liveView(live, files, groupOf, blockOf) : null,
    // The blocks in force, and the lifted ones: the history stays.
    blocks: { inForce, history: blocks.filter((b) => b.lifted) },
    groups: [...new Set(SLOTS.map((s) => s.group))],
  };
}

/** One block to write: the organisation, the part, the reasons, who blocks, and how the block is named. */
interface NewBlock {
  tenantId: string;
  part: BlockPart;
  body: z.infer<typeof Block>;
  staff: { email: string };
  label: (name: string, p: BlockPart) => string;
}

/**
 * Writes a block and its statement of reasons in the transaction, after checking the organisation, its set,
 * the part and that no block of it is in force.
 */
async function insertBlock(tx: Sql, nb: NewBlock) {
  const { tenantId, part, body, staff, label } = nb;
  const [t] = await tx<{ name: string }[]>`select name from tenants where id = ${tenantId} for update`;
  if (!t) throw new AuthError(404, "not_found", "no such organisation");
  const [r] = await tx<
    Row[]
  >`select tenant_id, name, manifest, version, pending_manifest, pending_version from tenant_mascot where tenant_id = ${tenantId}`;
  if (!r) throw new AuthError(404, "organisation_mascot_none", "the organisation has no mascot set");
  if (part.part !== "set") {
    // Only what the set has, live or being built.
    const has = (m: Manifest | null) =>
      !!m && (part.part === "slot" ? !!m.stills?.[part.key] : (m.speech ?? []).some((v) => v.variant === part.key));
    if (!has(r.manifest) && !has(r.pendingManifest))
      throw new AuthError(
        404,
        part.part === "slot" ? "mascot_slot_empty" : "mascot_speech_empty",
        "the set has nothing there",
      );
  }
  const key = part.part === "set" ? "" : part.key;
  const [open] =
    await tx`select 1 from tenant_mascot_blocks where tenant_id = ${tenantId} and part = ${part.part} and key = ${key} and lifted_at is null`;
  if (open) throw new AuthError(409, "mascot_block_exists", "this is blocked already");
  const [b] = await tx<{ id: string }[]>`
        insert into tenant_mascot_blocks (tenant_id, part, key, facts, ground, rule, name, version, blocked_by)
        values (${tenantId}, ${part.part}, ${key}, ${body.reason}, ${body.ground}, ${body.rule}, ${r.name}, ${r.version}, ${staff.email})
        returning id`;
  // The portal's sweep mails it to the organisation's global administrators within a minute, in their language.
  const [s] = await tx<{ id: string; ref: string }[]>`
        insert into statements_of_reasons (tenant_id, decided_by, operator, action, item_kind, item_id, item_label, facts, ground, rule)
        values (${tenantId}, 'platform', ${staff.email}, 'visibility_restricted', 'organisation_mascot', ${b!.id}, ${label(r.name, part)}, ${body.reason}, ${body.ground}, ${body.rule})
        returning id, ref`;
  await tx`update tenant_mascot_blocks set statement_id = ${s!.id} where id = ${b!.id}`;
  return {
    organisation: t.name,
    version: r.version,
    blockId: b!.id,
    statement: { id: s!.id, ref: Number(s!.ref) },
  };
}

/** What the mascot routes share: the portal's connection, the audit and the two guards. */
interface MascotCtx {
  sql: Sql;
  auth: Auth;
  readers: { preHandler: ReturnType<typeof guard> };
  admins: { preHandler: ReturnType<typeof guard> };
}

/** Organisations' mascots: the list and one set for the readers, blocking and lifting for the administrators. */
export function organisationMascotRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  // Reading as the other moderation views (admin, support, operations, auditor); blocking and lifting are the administrators' alone.
  const readers = { preHandler: guard("orgMascots", "read") };
  const admins = {
    preHandler: guard("orgMascots", "write", "only the platform's administrators block or unblock a mascot"),
  };

  const ctx: MascotCtx = { sql, auth, readers, admins };
  registerReading(app, ctx);
  registerBlocks(app, ctx);
}

/** The list, one organisation's set (each opening logged) and a file of the live set for the preview. */
function registerReading(app: FastifyInstance, ctx: MascotCtx) {
  const { sql, auth, readers } = ctx;
  app.get("/api/organisation-mascots", readers, async () => {
    await ready(sql);
    return list(sql);
  });

  /** One organisation's set; every opening is in the console's log. */
  app.get<{ Params: { id: string } }>("/api/organisation-mascots/:id", readers, async (req) => {
    const { id } = Id.parse(req.params);
    await ready(sql);
    const view = await detail(sql, id);
    await auth.audit(
      req.staff!.id,
      "organisation_mascot_viewed",
      { tenantId: id, organisation: view.organisation.name, version: view.live?.version ?? null },
      req.ip,
    );
    return view;
  });

  /**
   * A file of the live set, for the preview only: its stored type, never sniffed, never run, never
   * cached. Also of what is blocked: the platform's team checks what it blocked.
   */
  app.get<{ Params: { id: string; version: string; name: string } }>(
    "/api/organisation-mascots/:id/files/:version/:name",
    readers,
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const { version, name } = req.params;
      await ready(sql);
      if (!VERSION.test(version) || !FILE_NAME.test(name)) throw new AuthError(404, "not_found", "no such file");
      const [f] = await sql<{ bytes: Buffer; contentType: string }[]>`
      select f.bytes, f.content_type from tenant_mascot_files f join tenant_mascot m on m.tenant_id = f.tenant_id and m.version = f.version
      where f.tenant_id = ${id} and f.version = ${version} and f.name = ${name}`;
      if (!f) throw new AuthError(404, "not_found", "no such file");
      return reply
        .header("content-type", f.contentType)
        .header("content-security-policy", "default-src 'none'; sandbox")
        .header("x-content-type-options", "nosniff")
        .header("cache-control", "private, no-store")
        .header("content-disposition", "inline")
        .send(f.bytes);
    },
  );
}

/** Blocking a set or one part of it, and lifting a block. */
function registerBlocks(app: FastifyInstance, ctx: MascotCtx) {
  const { sql, auth, admins } = ctx;
  /** What a block names in English (the console's lists; the portal names it in each reader's language). */
  const label = (name: string, p: BlockPart) =>
    (p.part === "set"
      ? `Mascot “${name}”`
      : p.part === "slot"
        ? `Mascot “${name}”, picture “${p.key}”`
        : `Mascot “${name}”, speech loop “${p.key}”`
    ).slice(0, 300);

  /**
   * Blocks the whole set or one part of it, with the reason: its people no longer see it. Nothing of
   * the set is touched. The organisation's audit trail and a statement of reasons tell its global
   * administrators what is blocked and why.
   */
  app.post<{ Params: { id: string } }>("/api/organisation-mascots/:id/blocks", admins, async (req, reply) => {
    const { id: tenantId } = Id.parse(req.params);
    await ready(sql);
    const body = Block.parse(req.body ?? {});
    if (body.part === "set" && body.key)
      throw new AuthError(400, "validation_failed", "a block of the whole set names no slot");
    const part: BlockPart = body.part === "set" ? { part: "set" } : { part: body.part, key: body.key ?? "" };
    if (part.part === "slot" && (!SLOT.test(part.key) || !slotSpec(part.key)))
      throw new AuthError(404, "mascot_slot_unknown", "no such slot");
    if (part.part === "speech" && !isSpeechVariant(part.key))
      throw new AuthError(404, "mascot_speech_unknown", "no such speech loop");
    const staff = req.staff!;
    const done = await sql.begin(async (t$) =>
      insertBlock(t$ as unknown as Sql, { tenantId, part, body, staff, label }),
    );
    const key = part.part === "set" ? null : part.key;
    await orgAudit(sql, { tenantId, staff }, "mascot_blocked", `mascot_block:${done.blockId}`, {
      part: part.part,
      ...(key ? { key } : {}),
      version: done.version,
      reason: body.reason,
      ground: body.ground,
      rule: body.rule,
      statement: done.statement.ref,
    });
    await auth.audit(
      staff.id,
      "organisation_mascot_blocked",
      {
        tenantId,
        organisation: done.organisation,
        blockId: done.blockId,
        part: part.part,
        key,
        version: done.version,
        ground: body.ground,
        rule: body.rule,
        reason: body.reason,
        statement: done.statement.ref,
      },
      req.ip,
    );
    return reply.code(201).send({
      blocked: part.part,
      key,
      id: done.blockId,
      statement: done.statement,
      view: await detail(sql, tenantId),
    });
  });

  /** Lifts a block with a short note: its people see that part again; the row stays as the history. The portal's sweep tells the organisation. */
  app.post<{ Params: { id: string; blockId: string } }>(
    "/api/organisation-mascots/:id/blocks/:blockId/lift",
    admins,
    async (req) => {
      const { id: tenantId, blockId } = z.object({ id: z.uuid(), blockId: z.uuid() }).parse(req.params);
      await ready(sql);
      const { note } = Lift.parse(req.body ?? {});
      const staff = req.staff!;
      const [b] = await sql<{ part: string; key: string; organisation: string }[]>`
      update tenant_mascot_blocks b set lifted_at = now(), lifted_by = ${staff.email}, lift_note = ${note}
      from tenants t where t.id = b.tenant_id and b.id = ${blockId} and b.tenant_id = ${tenantId} and b.lifted_at is null
      returning b.part, b.key, t.name as organisation`;
      if (!b) throw new AuthError(404, "not_found", "no such block in force");
      const key = b.part === "set" ? null : b.key;
      await orgAudit(sql, { tenantId, staff }, "mascot_unblocked", `mascot_block:${blockId}`, {
        part: b.part,
        ...(key ? { key } : {}),
        note,
      });
      await auth.audit(
        staff.id,
        "organisation_mascot_unblocked",
        { tenantId, organisation: b.organisation, blockId, part: b.part, key, note },
        req.ip,
      );
      return { lifted: b.part, key, id: blockId, view: await detail(sql, tenantId) };
    },
  );
}
