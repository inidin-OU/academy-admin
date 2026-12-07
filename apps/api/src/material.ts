/** The console's routes for the platform's standard material list, its pictures and its shop links. */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { answer, ask, LINK_WAIT_MS, MAX_BLOB, wait, WAIT_MS } from "./platform-jobs.js";

/** As the portal's contracts (material-catalog.ts): the categories and the languages with written texts. */
const CATEGORIES = [
  "paper",
  "writing",
  "painting",
  "crafting",
  "modelling",
  "textile",
  "office",
  "tech",
  "safety",
  "other",
] as const;
const LANGUAGES = ["en", "de", "fr", "es", "it", "et"] as const;
/** A picture as the portal keeps it: "<owner>/<random>.<ext>", served by the portal under /v1/material-pictures/. */
const PICTURE = /^(platform|[0-9a-f-]{36})\/[A-Za-z0-9_-]{16,}\.(jpg|png|webp)$/;

const words = (max: number) =>
  z.object(
    Object.fromEntries(LANGUAGES.map((l) => [l, z.string().trim().max(max).default("")])) as Record<
      (typeof LANGUAGES)[number],
      z.ZodDefault<z.ZodString>
    >,
  );
/** A thing of the list: its category, names, units, price, shop link and picture. */
export const Entry = z.object({
  category: z.enum(CATEGORIES).default("other"),
  names: words(200).refine((n) => Object.values(n).some((v) => v), "name it in at least one language"),
  units: words(40).default({ de: "", en: "", fr: "", es: "", it: "", et: "" }),
  unitPriceCents: z.number().int().min(0).max(10_000_000).nullable().default(null),
  link: z
    .url()
    .max(2000)
    .refine((s) => /^https?:\/\//.test(s), "http or https")
    .nullable()
    .default(null),
  picture: z.string().regex(PICTURE).nullable().default(null),
});
/** Pictures to make with AI: for the things named, or for all without a picture. */
export const Pictures = z.object({
  ids: z.array(z.uuid()).min(1).max(200).optional(),
  missing: z.boolean().default(false),
  confirm: z.literal(true),
});
/** A picture to upload, as the portal's upload_standard_material_picture tool takes it: its type and its bytes in Base64. */
export const PICTURE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
/** A picture upload: its type, its bytes in Base64, and the thing to set it on. */
export const Upload = z.object({
  contentType: z.enum(PICTURE_TYPES).describe("The picture's type"),
  file: z
    .string()
    .min(1)
    .max(7_200_000)
    .regex(/^[A-Za-z0-9+/=\s]+$/, "Base64")
    .describe("The picture (JPEG, PNG or WebP, at most 5 MB), Base64-encoded"),
  entryId: z
    .uuid()
    .optional()
    .describe("A thing of the list to set the picture on; without it the picture is only stored"),
});
/** A shop's page to read once. */
export const FromLink = z.object({
  url: z
    .url()
    .max(2000)
    .refine((s) => /^https?:\/\//.test(s), "http or https"),
});
const Id = z.object({ id: z.uuid() });
const LIMIT = 2000;

/** Whether the bytes are what their type says: JPEG, PNG or WebP by their first bytes. */
export function pictureMatches(type: (typeof PICTURE_TYPES)[number], b: Buffer): boolean {
  if (type === "image/jpeg") return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (type === "image/png")
    return b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return (
    b.length > 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP"
  );
}

type Row = { id: string; updatedAt: Date } & Record<string, unknown>;

/** What the routes share: the database, the log, the list's select and reading one thing. */
function materialContext(db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const select = sql`select id, category, names, units, unit_price_cents, link, picture, archived, picture_queued, picture_error, updated_at from material_standard_entries`;
  const view = ({ updatedAt, ...r }: Row) => ({ ...r, updatedAt: updatedAt.toISOString() });
  const one = async (id: string) => {
    const [row] = await sql<Row[]>`${select} where id = ${id}`;
    if (!row) throw new AuthError(404, "not_found", "no such material");
    return view(row);
  };

  return { sql, auth, select, view, one };
}

type MaterialContext = ReturnType<typeof materialContext>;

/** The list, adding a thing, and queueing pictures made with AI. */
function registerMaterialList(app: FastifyInstance, ctx: MaterialContext) {
  const { sql, auth, select, view, one } = ctx;
  app.get("/api/material-standard", { preHandler: guard("material", "read") }, async () => {
    // Whether pictures can be made: the platform's OpenAI provider at OpenAI's own address, with a key.
    const [ai] =
      await sql`select 1 from platform.ai_connections where tenant_id is null and vendor = 'openai' and api_key is not null and endpoint is null limit 1`;
    return {
      entries: (await sql<Row[]>`${select} order by archived, position, id limit ${LIMIT}`).map(view),
      picturesPossible: !!ai,
    };
  });

  app.post("/api/material-standard", { preHandler: guard("material", "write") }, async (req, reply) => {
    const body = Entry.parse(req.body);
    const [row] = await sql<{ id: string }[]>`
      insert into material_standard_entries (category, names, units, unit_price_cents, link, picture, position, updated_by)
      values (${body.category}, ${sql.json(body.names)}, ${sql.json(body.units)}, ${body.unitPriceCents}, ${body.link}, ${body.picture},
        (select coalesce(max(position), 0) + 1 from material_standard_entries), null)
      returning id`;
    await auth.audit(req.staff!.id, "material_standard_added", { id: row!.id, category: body.category }, req.ip);
    return reply.code(201).send({ entry: await one(row!.id) });
  });

  // Before /:id, so "pictures" isn't taken for an id.
  app.post("/api/material-standard/pictures/generate", { preHandler: guard("material", "write") }, async (req) => {
    const body = Pictures.parse(req.body);
    if (!body.ids && !body.missing)
      throw new AuthError(400, "validation_failed", "ids: name the things, or ask for all that have no picture");
    const [ai] =
      await sql`select 1 from platform.ai_connections where tenant_id is null and vendor = 'openai' and api_key is not null and endpoint is null limit 1`;
    if (!ai)
      throw new AuthError(409, "platform_openai_missing", "set up an OpenAI provider for the platform's AI first");
    const rows = await sql`
      update material_standard_entries set picture_queued = true, picture_error = null
      where not archived and ${body.ids ? sql`id = any(${body.ids}::uuid[])` : sql`picture is null`}`;
    await auth.audit(
      req.staff!.id,
      "material_standard_pictures_queued",
      { queued: rows.count, missing: body.missing },
      req.ip,
    );
    return { queued: rows.count };
  });
}

/** The platform jobs: uploading a picture and reading a shop's page. */
function registerMaterialJobs(app: FastifyInstance, ctx: MaterialContext) {
  const { sql, auth, one } = ctx;
  /** A picture for the list (the console checks its type and size first), set on a thing when one is named. */
  app.post(
    "/api/material-standard/pictures",
    { preHandler: guard("material", "write"), bodyLimit: 7_400_000 },
    async (req, reply) => {
      const body = Upload.parse(req.body);
      const bytes = Buffer.from(body.file.replace(/\s+/g, ""), "base64");
      if (bytes.length > MAX_BLOB) throw new AuthError(413, "picture_too_big", "a picture has at most 5 MB");
      if (!pictureMatches(body.contentType, bytes))
        throw new AuthError(415, "unsupported_image", "the file isn't a JPEG, PNG or WebP picture of the type given");
      if (body.entryId) await one(body.entryId);
      const id = await ask(
        sql,
        "material_picture_upload",
        body.entryId ? { entryId: body.entryId } : {},
        req.staff!,
        bytes,
      );
      await auth.audit(
        req.staff!.id,
        "material_standard_picture_uploaded",
        { id: body.entryId ?? null, bytes: bytes.length, type: body.contentType, job: id },
        req.ip,
      );
      const out = answer(await wait(sql, id, WAIT_MS));
      return reply.code(out.status).send(out.body);
    },
  );

  /** Reads a shop's page once (up to about 20 seconds): its title, picture and price, to take into the form. */
  app.post("/api/material-standard/from-link", { preHandler: guard("material", "write") }, async (req, reply) => {
    const { url } = FromLink.parse(req.body);
    const id = await ask(sql, "material_from_link", { url }, req.staff!);
    await auth.audit(req.staff!.id, "material_standard_link_read", { url, job: id }, req.ip);
    const out = answer(await wait(sql, id, LINK_WAIT_MS));
    return reply.code(out.status).send(out.body);
  });
}

/** Changing a thing, and archiving or restoring it. */
function registerMaterialEntry(app: FastifyInstance, ctx: MaterialContext) {
  const { sql, auth, one } = ctx;
  app.put<{ Params: { id: string } }>(
    "/api/material-standard/:id",
    { preHandler: guard("material", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const body = Entry.parse(req.body);
      const rows = await sql`
      update material_standard_entries set category = ${body.category}, names = ${sql.json(body.names)}, units = ${sql.json(body.units)},
        unit_price_cents = ${body.unitPriceCents}, link = ${body.link}, picture = ${body.picture}, updated_by = null, updated_at = now()
      where id = ${id}`;
      if (!rows.count) throw new AuthError(404, "not_found", "no such material");
      await auth.audit(req.staff!.id, "material_standard_changed", { id, category: body.category }, req.ip);
      return { entry: await one(id) };
    },
  );

  app.patch<{ Params: { id: string } }>(
    "/api/material-standard/:id",
    { preHandler: guard("material", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const { archived } = z.object({ archived: z.boolean() }).parse(req.body);
      const rows =
        await sql`update material_standard_entries set archived = ${archived}, updated_by = null, updated_at = now() where id = ${id}`;
      if (!rows.count) throw new AuthError(404, "not_found", "no such material");
      await auth.audit(
        req.staff!.id,
        archived ? "material_standard_archived" : "material_standard_restored",
        { id },
        req.ip,
      );
      return { entry: await one(id) };
    },
  );
}

/**
 * The platform's standard material list (the portal's ADR 0199): what courses often need, in every
 * language of the interface, with an optional price, shop and picture. Organisations take things
 * from it into their own catalog. Things are archived, not deleted. Pictures made with AI are queued
 * here; the portal's worker makes them one at a time with the platform's OpenAI provider (ADR 0210).
 * Uploading a picture and reading a shop's page are platform jobs: the picture goes into the
 * portal's object store, the shop's page is read by the portal (through its proxy for materials).
 */
export function materialRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = materialContext(db, config);
  registerMaterialList(app, ctx);
  registerMaterialJobs(app, ctx);
  registerMaterialEntry(app, ctx);
}
