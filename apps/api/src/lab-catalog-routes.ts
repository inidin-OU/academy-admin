import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { activeEntries, catalogOf, ENTRY_KINDS, type CatalogEntry } from "./lab-catalog-db.js";
import { envPreviewKinds, envTestAdapters, resolveEnvironment } from "./lab-catalog.js";

/*
 * Lab → Catalogue (the portal's ADR 0493 K4c): the environments' bases, building blocks, resource
 * classes and earlier keys of bases, as the console keeps them. An entry is checked by its kind before
 * it is kept, and the catalogue with it must still resolve each base on its own: what the portal reads
 * from here is a catalogue it can use. A template newer than the entry is offered, never applied.
 */

const Key = z.string().regex(/^[a-z0-9][a-z0-9.-]{0,59}$/);
const Line = z.string().min(1).max(2000);
const Shell = z.string().min(1).max(4000);

/** A base's or block's services, started in the session (the portal's ADR 0187). */
const Services = z
  .array(
    z
      .object({
        name: z.string().min(1).max(40),
        port: z.number().int().min(1024).max(65535),
        init: Shell,
        start: Shell,
        ready: Shell.optional(),
        dump: Shell.optional(),
        restore: Shell.optional(),
      })
      .strict(),
  )
  .max(5);

/** What an entry's data may be, by kind: checked before it is kept, so the catalogue stays one the portal can read. */
export const ENTRY_DATA = {
  base: z
    .object({
      key: Key,
      title: z.string().min(1).max(80),
      language: z.enum(["python", "javascript", "go", "java", "powershell", "php", "cobol", "workplace"]),
      version: z.string().min(1).max(40),
      preview: z.object({ kind: z.enum(envPreviewKinds), port: z.number().int().min(1024).max(65535).optional() }),
      actions: z.record(z.string().regex(/^[a-z][a-z0-9-]{0,29}$/), z.string().min(1).max(500)),
      tests: z.array(z.enum(envTestAdapters)).max(envTestAdapters.length),
      editor: z.array(z.string().min(1).max(40)).max(20),
      from: z.string().regex(/^[a-z0-9][a-z0-9./:_-]{0,199}$/),
      smoke: Shell,
      // A base's own services (the workplace app, the portal's ADR 0549) and the model bridge of its sessions.
      services: Services.optional(),
      modelBridge: z.boolean().optional(),
    })
    .strict(),
  block: z
    .object({
      key: Key,
      title: z.string().min(1).max(80),
      kind: z.enum(["service", "tool", "extension"]),
      bases: z.array(Key).max(50),
      conflicts: z.array(Key).max(50),
      memoryMb: z.number().int().min(0).max(65536),
      recipe: z.record(z.string().max(60), z.array(Line).max(50)),
      services: Services.optional(),
      smoke: Shell.optional(),
    })
    .strict(),
  resource: z
    .object({
      cpus: z.number().int().min(1).max(64),
      memoryMb: z.number().int().min(256).max(262144),
      diskMb: z.number().int().min(256).max(1048576),
      places: z.number().int().min(1).max(16),
    })
    .strict(),
  alias: z.object({ to: Key }).strict(),
} as const;

const Params = z.object({
  kind: z.enum(ENTRY_KINDS),
  key: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,59}$/),
});
const hashOf = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex").slice(0, 16);

function staffOf(req: FastifyRequest): string {
  if (!req.staff) throw new AuthError(401, "unauthenticated", "sign in first");
  return req.staff.id;
}

/** The entry's data checked by its kind; a base's or a block's own key is the entry's. */
function checked(kind: (typeof ENTRY_KINDS)[number], key: string, data: unknown): unknown {
  const parsed = ENTRY_DATA[kind].safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new AuthError(
      400,
      "lab_catalog_invalid",
      `${issue?.path.join(".") || "data"}: ${issue?.message ?? "invalid"}`,
    );
  }
  if ((kind === "base" || kind === "block") && (parsed.data as { key: string }).key !== key)
    throw new AuthError(400, "lab_catalog_key_mismatch", "the entry's key and the key in its data differ");
  return parsed.data;
}

/** The catalogue with this entry changed must still resolve every base on its own. */
async function stillResolves(sql: Db["core"], change: CatalogEntry, archived: boolean): Promise<void> {
  const rows = await activeEntries(sql);
  const rest = rows.filter((r) => !(r.kind === change.kind && r.key === change.key));
  const cat = catalogOf(archived ? rest : [...rest, change]);
  for (const base of cat.bases)
    try {
      resolveEnvironment(
        { base: base.key, blocks: [], resources: "M", lifecycle: "session", preview: base.preview, tests: [] },
        cat,
      );
    } catch (err) {
      throw new AuthError(
        400,
        "lab_catalog_breaks",
        `the base ${base.key} wouldn't resolve any more: ${(err as Error).message}`,
      );
    }
}

export function labCatalogRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("labCatalog", "read") };
  const write = { preHandler: guard("labCatalog", "write") };

  async function view() {
    const entries = await sql<
      (Omit<CatalogEntry, "data"> & {
        data: string;
        templateHash: string | null;
        updatedAt: Date;
        archivedAt: Date | null;
        offered: string | null;
      })[]
    >`
      select e.kind, e.key, e.position, e.data::text as data, e.template_hash, e.updated_at, e.archived_at, t.hash as offered
      from lab_env_catalog e left join lab_env_catalog_templates t on t.kind = e.kind and t.key = e.key
      order by e.kind, e.position, e.key`;
    const missing = await sql<{ kind: string; key: string }[]>`
      select t.kind, t.key from lab_env_catalog_templates t
      where not exists (select 1 from lab_env_catalog e where e.kind = t.kind and e.key = t.key) order by t.kind, t.key`;
    return {
      entries: entries.map(({ offered, updatedAt, archivedAt, data, ...e }) => ({
        ...e,
        data: JSON.parse(data) as unknown,
        updatedAt: updatedAt.toISOString(),
        archivedAt: archivedAt?.toISOString() ?? null,
        templateNewer: !!offered && offered !== e.templateHash,
      })),
      templatesWithoutEntry: missing,
    };
  }

  app.get("/api/lab/catalog", read, async () => view());

  // An entry changed or added: checked by its kind, and the catalogue must still resolve every base.
  app.put<{ Params: { kind: string; key: string } }>("/api/lab/catalog/:kind/:key", write, async (req) => {
    const staff = staffOf(req);
    const { kind, key } = Params.parse(req.params);
    const body = z
      .object({ data: z.unknown(), position: z.number().int().min(0).max(10000).optional() })
      .parse(req.body);
    const data = checked(kind, key, body.data);
    const [now] = await sql<
      { position: number }[]
    >`select position from lab_env_catalog where kind = ${kind} and key = ${key}`;
    const position = body.position ?? now?.position ?? 1000;
    await stillResolves(sql, { kind, key, position, data }, false);
    await sql`
      insert into lab_env_catalog (kind, key, position, data, updated_by)
      values (${kind}, ${key}, ${position}, ${JSON.stringify(data)}::text::json, ${staff})
      on conflict (kind, key) do update set data = excluded.data, position = excluded.position,
        updated_at = now(), updated_by = excluded.updated_by`;
    await auth.audit(staff, "lab_catalog_entry", { kind, key, hash: hashOf(data) }, req.ip);
    return view();
  });

  // Archived: new environments can't use it; those made with it keep theirs.
  app.post<{ Params: { kind: string; key: string } }>("/api/lab/catalog/:kind/:key/archive", write, async (req) => {
    const staff = staffOf(req);
    const { kind, key } = Params.parse(req.params);
    const { archived } = z.object({ archived: z.boolean() }).parse(req.body);
    const entry = (
      await sql<CatalogEntry[]>`select kind, key, position, data::text as data from lab_env_catalog
      where kind = ${kind} and key = ${key}`
    ).map((e) => ({ ...e, data: JSON.parse(e.data as string) as unknown }))[0];
    if (!entry) throw new AuthError(404, "not_found", "no such catalogue entry");
    await stillResolves(sql, entry, archived);
    await sql`update lab_env_catalog set archived_at = ${archived ? sql`now()` : null}, updated_at = now(), updated_by = ${staff}
      where kind = ${kind} and key = ${key}`;
    await auth.audit(staff, archived ? "lab_catalog_archived" : "lab_catalog_unarchived", { kind, key }, req.ip);
    return view();
  });

  // A template taken over (plan E6): its data and order into the entry, or a new entry from it.
  app.post<{ Params: { kind: string; key: string } }>(
    "/api/lab/catalog/:kind/:key/take-template",
    write,
    async (req) => {
      const staff = staffOf(req);
      const { kind, key } = Params.parse(req.params);
      // The template's JSON as text: copied as written, its keys in their order.
      const [t] = await sql<{ position: number; data: string; hash: string }[]>`
      select position, data::text as data, hash from lab_env_catalog_templates where kind = ${kind} and key = ${key}`;
      if (!t) throw new AuthError(404, "lab_catalog_no_template", "there is no template for this entry");
      await stillResolves(sql, { kind, key, position: t.position, data: JSON.parse(t.data) as unknown }, false);
      await sql`
      insert into lab_env_catalog (kind, key, position, data, template_hash, updated_by)
      values (${kind}, ${key}, ${t.position}, ${t.data}::text::json, ${t.hash}, ${staff})
      on conflict (kind, key) do update set data = excluded.data, position = excluded.position,
        template_hash = excluded.template_hash, archived_at = null, updated_at = now(), updated_by = excluded.updated_by`;
      await auth.audit(staff, "lab_catalog_template_taken", { kind, key, hash: t.hash }, req.ip);
      return view();
    },
  );
}
