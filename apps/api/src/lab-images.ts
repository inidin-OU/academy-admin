import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { labMoveRoutes } from "./lab-moves.js";

/*
 * The image builder (plan "Lab-Knoten einfach", step K3; the portal's ADR 0493). Lab images are
 * descriptions in the console's tables (migration 0032): an image of the platform by key, its
 * versions (a recipe's files and its smoke test, at most 1 MB, never changed afterwards), and which
 * version each node is to have. A node builds the version assigned to it and runs it once its smoke
 * test passed under gVisor; the portal notes that. Here: the templates the portal's update read, the
 * images with their versions and nodes, a new version, taking a newer template, choosing a node's
 * version, a rebuild, archiving, and a node's build proxy. The organisations' own images come with K5.
 * Since ADR 0014 a node also keeps older versions that running courses hold (lab_node_image_holds,
 * written by the portal): shown per node with their build, and a failed one built again on request (ADR 0020).
 */

const KEY = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** A path in a recipe: plain segments, no dot-dot, no leading dot (the portal checks the same). */
const PATH = /^[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
export const RECIPE_MAX_BYTES = 1024 * 1024;
const RECIPE_MAX_FILES = 64;
/** As the portal: a build without an answer for this long counts as lost. */
const BUILD_LEASE_MS = 90 * 60_000;
/** A proxy for the builds (plan E3): http(s)://host[:port], or none (directly). */
const PROXY = /^https?:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?\/?$/;

const Id = z.object({ id: z.uuid() });
const NodeParams = z.object({ id: z.uuid(), nodeId: z.uuid() });
const VersionParams = z.object({ id: z.uuid(), number: z.coerce.number().int().min(1) });
const HeldParams = z.object({ id: z.uuid(), nodeId: z.uuid(), number: z.coerce.number().int().min(1) });
/** A file as the page sends it: text (most of them) or, kept from a version before, its base64. */
const File = z.union([
  z.object({ path: z.string().regex(PATH).max(200), text: z.string().max(RECIPE_MAX_BYTES) }).strict(),
  z.object({ path: z.string().regex(PATH).max(200), base64: z.string().max(2 * RECIPE_MAX_BYTES) }).strict(),
]);
const RecipeBody = z.object({
  files: z.array(File).min(1).max(RECIPE_MAX_FILES),
  smoke: z.string().trim().max(2000).nullable().default(null),
});

export interface Recipe {
  files: Record<string, string>;
  smoke: string | null;
}

/**
 * The recipe's hash, the portal's recipeHash: `sha256sum` of each `./<path>` in byte order, the
 * SHA-256 of those lines, its first 16 hex.
 */
export function recipeHash(files: Record<string, string>): string {
  const lines = Object.entries(files)
    .map(([path, b64]) => ({ name: `./${path}`, content: Buffer.from(b64, "base64") }))
    .sort((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)))
    .map((f) => `${createHash("sha256").update(f.content).digest("hex")}  ${f.name}\n`)
    .join("");
  return createHash("sha256").update(lines).digest("hex").slice(0, 16);
}

/** The page's files into a recipe, checked: a Dockerfile, plain paths once each, at most 1 MB. */
export function recipeOf(body: z.infer<typeof RecipeBody>): { recipe: Recipe; hash: string; bytes: number } {
  const files: Record<string, string> = {};
  for (const f of body.files) {
    if (files[f.path] !== undefined)
      throw new AuthError(400, "lab_image_file_twice", `the file ${f.path} is there twice`);
    files[f.path] = "text" in f ? Buffer.from(f.text, "utf8").toString("base64") : f.base64;
  }
  if (!files.Dockerfile) throw new AuthError(400, "lab_image_no_dockerfile", "a recipe needs a Dockerfile");
  const bytes =
    Object.values(files).reduce((n, b64) => n + Buffer.from(b64, "base64").length, 0) + (body.smoke?.length ?? 0);
  if (bytes > RECIPE_MAX_BYTES)
    throw new AuthError(400, "lab_image_too_large", "a recipe is at most 1 MB: build large things in the Dockerfile");
  return { recipe: { files, smoke: body.smoke || null }, hash: recipeHash(files), bytes };
}

type NodeState = "waiting" | "building" | "active" | "failed" | "removing";

interface NodeRow {
  imageId: string;
  nodeId: string;
  nodeName: string | null;
  wanted: number | null;
  active: number | null;
  buildNumber: number | null;
  rebuildRequestedAt: Date | null;
  buildStartedAt: Date | null;
  buildFinishedAt: Date | null;
  buildOk: boolean | null;
  buildLog: string | null;
  builtAt: Date | null;
  sizeMb: number | null;
}

/** A node's state for an image, as the portal hands builds out (node-images.ts there). */
export function nodeState(r: Omit<NodeRow, "imageId" | "nodeId" | "nodeName">, now = Date.now()): NodeState {
  if (r.wanted === null) return "removing";
  const running = !r.buildFinishedAt && !!r.buildStartedAt && now - r.buildStartedAt.getTime() < BUILD_LEASE_MS;
  if (running) return "building";
  if (r.active === r.wanted && !(r.rebuildRequestedAt && r.rebuildRequestedAt > (r.buildStartedAt ?? new Date(0))))
    return "active";
  if (r.buildNumber === r.wanted && r.buildOk === false) return "failed";
  return "waiting";
}

/** A held version's state on a node (ADR 0014): its build, as the portal hands held builds out (node-images.ts there). */
export type HeldState = "waiting" | "building" | "built" | "failed";

/**
 * The portal hands out a held version a node lacks (no row) or whose build went unanswered past the lease; a
 * failed one stays failed until it is built again here (ADR 0020).
 */
export function heldState(
  r: { buildStartedAt: Date; buildFinishedAt: Date | null; buildOk: boolean | null },
  now = Date.now(),
): HeldState {
  if (r.buildOk === true) return "built";
  if (r.buildOk === false) return "failed";
  if (!r.buildFinishedAt && now - r.buildStartedAt.getTime() < BUILD_LEASE_MS) return "building";
  return "waiting";
}

interface HeldRow {
  nodeId: string;
  imageId: string;
  number: number;
  buildStartedAt: Date;
  buildFinishedAt: Date | null;
  buildOk: boolean | null;
  buildLog: string | null;
  builtAt: Date | null;
  sizeMb: number | null;
}

/** The older versions of the platform's images that nodes keep for running courses, newest first. */
async function heldRows(sql: Sql): Promise<HeldRow[]> {
  return sql<HeldRow[]>`
    select h.node_id, v.image_id, v.number, h.build_started_at, h.build_finished_at, h.build_ok,
      h.build_log, h.built_at, h.size_mb
    from lab_node_image_holds h
    join lab_image_versions v on v.id = h.version_id
    join lab_images i on i.id = v.image_id and i.tenant_id is null
    order by v.number desc`;
}

/** A held version as the pages show it. */
const heldView = (h: HeldRow) => ({
  number: h.number,
  state: heldState(h),
  startedAt: h.buildStartedAt.toISOString(),
  finishedAt: h.buildFinishedAt?.toISOString() ?? null,
  builtAt: h.builtAt?.toISOString() ?? null,
  sizeMb: h.sizeMb,
  log: h.buildLog,
});

/** Who acts: the guard has let only a signed-in team member through. */
function staffOf(req: FastifyRequest): string {
  if (!req.staff) throw new AuthError(401, "unauthenticated", "sign in first");
  return req.staff.id;
}

/** Every platform image with its versions (no files), its nodes, and whether its template is newer. */
async function view(sql: Sql) {
  const images = await sql<
    {
      id: string;
      key: string;
      title: string;
      templateKey: string | null;
      archivedAt: Date | null;
      createdAt: Date;
      templateHash: string | null;
    }[]
  >`
    select i.id, i.key, i.title, i.template_key, i.archived_at, i.created_at, t.recipe_hash as template_hash
    from lab_images i left join lab_image_templates t on t.key = i.template_key
    where i.tenant_id is null order by i.archived_at nulls first, i.key`;
  const versions = await sql<
    {
      imageId: string;
      number: number;
      recipeHash: string;
      sizeBytes: number;
      fromTemplateHash: string | null;
      createdAt: Date;
    }[]
  >`
    select v.image_id, v.number, v.recipe_hash, v.size_bytes, v.from_template_hash, v.created_at
    from lab_image_versions v join lab_images i on i.id = v.image_id where i.tenant_id is null
    order by v.number desc`;
  const nodes = await sql<NodeRow[]>`
    select ni.image_id, ni.node_id, n.name as node_name, w.number as wanted, a.number as active, b.number as build_number,
      ni.rebuild_requested_at, ni.build_started_at, ni.build_finished_at, ni.build_ok, ni.build_log, ni.built_at, ni.size_mb
    from lab_node_images ni
    join lab_images i on i.id = ni.image_id and i.tenant_id is null
    left join lab_nodes n on n.id = ni.node_id
    left join lab_image_versions w on w.id = ni.wanted_version
    left join lab_image_versions a on a.id = ni.active_version
    left join lab_image_versions b on b.id = ni.build_version
    order by n.name`;
  const held = await heldRows(sql);
  const templates = await sql<{ key: string; recipeHash: string; sizeBytes: number; seenAt: Date }[]>`
    select key, recipe_hash, size_bytes, seen_at from lab_image_templates order by key`;
  const labNodes = await sql<
    { id: string; name: string; tenantId: string | null; status: string; buildProxy: string | null }[]
  >`
    select id, name, tenant_id, status, to_jsonb(n)->>'build_proxy' as build_proxy
    from lab_nodes n where status <> 'removed' order by name`;
  return {
    templates: templates.map((t) => ({ ...t, seenAt: t.seenAt.toISOString() })),
    nodes: labNodes,
    images: images.map((i) => {
      const mine = versions.filter((v) => v.imageId === i.id);
      const latest = mine[0];
      return {
        id: i.id,
        key: i.key,
        title: i.title,
        templateKey: i.templateKey,
        archivedAt: i.archivedAt?.toISOString() ?? null,
        createdAt: i.createdAt.toISOString(),
        // A newer template is an offer (plan E6): its hash differs from every version taken from it.
        templateNewer: !!i.templateHash && !mine.some((v) => v.fromTemplateHash === i.templateHash),
        versions: mine.map((v) => ({
          number: v.number,
          recipeHash: v.recipeHash,
          sizeBytes: v.sizeBytes,
          fromTemplateHash: v.fromTemplateHash,
          createdAt: v.createdAt.toISOString(),
        })),
        nodes: nodes
          .filter((n) => n.imageId === i.id)
          .map((n) => ({
            nodeId: n.nodeId,
            nodeName: n.nodeName,
            wanted: n.wanted,
            active: n.active,
            state: nodeState(n),
            outdated: n.wanted !== null && !!latest && n.wanted < latest.number,
            builtAt: n.builtAt?.toISOString() ?? null,
            sizeMb: n.sizeMb,
            lastBuild: n.buildStartedAt
              ? {
                  number: n.buildNumber,
                  startedAt: n.buildStartedAt.toISOString(),
                  finishedAt: n.buildFinishedAt?.toISOString() ?? null,
                  ok: n.buildOk,
                  log: n.buildLog,
                }
              : null,
            // The older versions it keeps for running courses (ADR 0014), each with its build.
            held: held.filter((h) => h.imageId === i.id && h.nodeId === n.nodeId).map(heldView),
          })),
      };
    }),
  };
}

async function platformImage(sql: Sql, id: string): Promise<{ id: string; key: string; archivedAt: Date | null }> {
  const [image] = await sql<{ id: string; key: string; archivedAt: Date | null }[]>`
    select id, key, archived_at from lab_images where id = ${id} and tenant_id is null`;
  if (!image) throw new AuthError(404, "not_found", "no such image");
  return image;
}

/** A new version of an image from a recipe: the next number. */
export async function addVersion(
  sql: Sql,
  imageId: string,
  made: { recipe: Recipe; hash: string; bytes: number },
  staff: string,
  fromTemplate: string | null = null,
): Promise<number> {
  const [v] = await sql<{ number: number }[]>`
    insert into lab_image_versions (image_id, number, recipe, recipe_hash, size_bytes, from_template_hash, created_by)
    select ${imageId}, coalesce(max(number), 0) + 1, ${sql.json(made.recipe as never)}, ${made.hash}, ${made.bytes}, ${fromTemplate}, ${staff}
    from lab_image_versions where image_id = ${imageId}
    returning number`;
  if (!v) throw new AuthError(500, "lab_image_version_failed", "the version could not be made");
  return v.number;
}

/** The image builder's routes (lab.ts registers them beside the nodes'): the images, and their nodes. */
export function labImageRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = { sql: db.core, auth: new Auth(db.admin, config) };
  imageRoutes(app, ctx);
  nodeRoutes(app, ctx);
  labMoveRoutes(app, ctx);
}

const read = { preHandler: guard("labImages", "read") };
const write = { preHandler: guard("labImages", "write") };

/** The images: the view, one version's files, a new image or version, a newer template, archiving. */
function imageRoutes(app: FastifyInstance, { sql, auth }: { sql: Sql; auth: Auth }) {
  app.get("/api/lab/images", read, async () => view(sql));

  // One version's recipe, its files as text where they are text (else base64, kept as they are).
  app.get<{ Params: { id: string; number: string } }>("/api/lab/images/:id/versions/:number", read, async (req) => {
    const { id, number } = VersionParams.parse(req.params);
    await platformImage(sql, id);
    const [v] = await sql<{ recipe: Recipe; recipeHash: string }[]>`
      select recipe, recipe_hash from lab_image_versions where image_id = ${id} and number = ${number}`;
    if (!v) throw new AuthError(404, "not_found", "no such version");
    const files = Object.entries(v.recipe.files).map(([path, base64]) => {
      const buf = Buffer.from(base64, "base64");
      const text = buf.toString("utf8");
      return Buffer.from(text, "utf8").equals(buf) && !text.includes("\u0000") ? { path, text } : { path, base64 };
    });
    return { number, hash: v.recipeHash, smoke: v.recipe.smoke, files };
  });

  // A new image: from a template, as a copy of another's newest version, or with a recipe of its own.
  app.post("/api/lab/images", write, async (req, reply) => {
    const staff = staffOf(req);
    const body = z
      .object({
        key: z.string().regex(KEY),
        title: z.string().trim().min(1).max(120),
        template: z.string().regex(KEY).optional(),
        copyOf: z.uuid().optional(),
        recipe: RecipeBody.optional(),
      })
      .parse(req.body);
    let made: { recipe: Recipe; hash: string; bytes: number };
    let fromTemplate: string | null = null;
    if (body.template) {
      const [t] = await sql<{ recipe: Recipe; recipeHash: string; sizeBytes: number }[]>`
        select recipe, recipe_hash, size_bytes from lab_image_templates where key = ${body.template}`;
      if (!t) throw new AuthError(404, "not_found", "no such template");
      made = { recipe: t.recipe, hash: t.recipeHash, bytes: t.sizeBytes };
      fromTemplate = t.recipeHash;
    } else if (body.copyOf) {
      const [v] = await sql<{ recipe: Recipe; recipeHash: string; sizeBytes: number }[]>`
        select v.recipe, v.recipe_hash, v.size_bytes from lab_image_versions v join lab_images i on i.id = v.image_id
        where i.id = ${body.copyOf} and i.tenant_id is null order by v.number desc limit 1`;
      if (!v) throw new AuthError(404, "not_found", "no such image");
      made = { recipe: v.recipe, hash: v.recipeHash, bytes: v.sizeBytes };
    } else if (body.recipe) made = recipeOf(body.recipe);
    else throw new AuthError(400, "lab_image_no_recipe", "give a template, an image to copy or a recipe");
    const image = await sql.begin(async (tx) => {
      const [i] = await tx<{ id: string }[]>`
        insert into lab_images (tenant_id, key, title, template_key, created_by)
        values (null, ${body.key}, ${body.title}, ${body.template ?? null}, ${staff})
        on conflict (tenant_id, key) do nothing returning id`;
      if (!i) throw new AuthError(409, "lab_image_key_taken", `there is an image ${body.key} already`);
      await addVersion(tx as unknown as Sql, i.id, made, staff, fromTemplate);
      return i;
    });
    await auth.audit(
      staff,
      "lab_image_created",
      { id: image.id, key: body.key, template: body.template ?? null },
      req.ip,
    );
    return reply.code(201).send({ id: image.id, ...(await view(sql)) });
  });

  // A new version; the ones before stay as they were, and nodes keep theirs until it is chosen for them.
  app.post<{ Params: { id: string } }>("/api/lab/images/:id/versions", write, async (req, reply) => {
    const staff = staffOf(req);
    const { id } = Id.parse(req.params);
    const image = await platformImage(sql, id);
    if (image.archivedAt) throw new AuthError(409, "lab_image_archived", "the image is archived");
    const number = await addVersion(sql, id, recipeOf(RecipeBody.parse(req.body)), staff);
    await auth.audit(staff, "lab_image_version", { id, key: image.key, number }, req.ip);
    return reply.code(201).send({ number, ...(await view(sql)) });
  });

  // A newer template taken over (plan E6): a new version from it; an update never does this by itself.
  app.post<{ Params: { id: string } }>("/api/lab/images/:id/take-template", write, async (req, reply) => {
    const staff = staffOf(req);
    const { id } = Id.parse(req.params);
    const image = await platformImage(sql, id);
    const [t] = await sql<{ recipe: Recipe; recipeHash: string; sizeBytes: number }[]>`
      select t.recipe, t.recipe_hash, t.size_bytes from lab_image_templates t join lab_images i on i.template_key = t.key
      where i.id = ${id}`;
    if (!t) throw new AuthError(404, "not_found", "the image has no template");
    const number = await addVersion(
      sql,
      id,
      { recipe: t.recipe, hash: t.recipeHash, bytes: t.sizeBytes },
      staff,
      t.recipeHash,
    );
    await auth.audit(staff, "lab_image_version", { id, key: image.key, number, template: t.recipeHash }, req.ip);
    return reply.code(201).send({ number, ...(await view(sql)) });
  });
}

/** Which version a node is to have, a rebuild there, and the node's build proxy. */
function nodeRoutes(app: FastifyInstance, { sql, auth }: { sql: Sql; auth: Auth }) {
  // Which version a node is to have; null: it drops the image. The node builds it at its next look.
  app.put<{ Params: { id: string; nodeId: string } }>("/api/lab/images/:id/nodes/:nodeId", write, async (req) => {
    const staff = staffOf(req);
    const { id, nodeId } = NodeParams.parse(req.params);
    const { version } = z.object({ version: z.number().int().min(1).nullable() }).parse(req.body);
    const image = await platformImage(sql, id);
    const [node] = await sql`select 1 from lab_nodes where id = ${nodeId} and status <> 'removed'`;
    if (!node) throw new AuthError(404, "not_found", "no such lab node");
    if (version === null) {
      await sql`update lab_node_images set wanted_version = null where node_id = ${nodeId} and image_id = ${id}`;
    } else {
      if (image.archivedAt) throw new AuthError(409, "lab_image_archived", "the image is archived");
      const [v] = await sql<{ id: string }[]>`
        select id from lab_image_versions where image_id = ${id} and number = ${version}`;
      if (!v) throw new AuthError(404, "not_found", "no such version");
      await sql`
        insert into lab_node_images (node_id, image_id, wanted_version, assigned_by)
        values (${nodeId}, ${id}, ${v.id}, ${staff})
        on conflict (node_id, image_id) do update set wanted_version = excluded.wanted_version,
          assigned_by = excluded.assigned_by, assigned_at = now()`;
    }
    await auth.audit(staff, "lab_image_assigned", { id, key: image.key, node: nodeId, version }, req.ip);
    return view(sql);
  });

  // The same version built anew on that node (after a failure, or for a base image's fixes).
  app.post<{ Params: { id: string; nodeId: string } }>(
    "/api/lab/images/:id/nodes/:nodeId/rebuild",
    write,
    async (req) => {
      const staff = staffOf(req);
      const { id, nodeId } = NodeParams.parse(req.params);
      const image = await platformImage(sql, id);
      const rows = await sql`
      update lab_node_images set rebuild_requested_at = now()
      where node_id = ${nodeId} and image_id = ${id} and wanted_version is not null returning 1`;
      if (!rows.length) throw new AuthError(404, "not_found", "the image isn't assigned to that node");
      await auth.audit(staff, "lab_image_rebuild", { id, key: image.key, node: nodeId }, req.ip);
      return view(sql);
    },
  );

  // A held version whose build failed on that node, built again (ADR 0020): its row goes, and the portal hands
  // the build out at the node's next claim as for a version it lacks. Only a failed one: a building or built
  // version stays as it is.
  app.post<{ Params: { id: string; nodeId: string; number: string } }>(
    "/api/lab/images/:id/nodes/:nodeId/held/:number/retry",
    write,
    async (req) => {
      const staff = staffOf(req);
      const { id, nodeId, number } = HeldParams.parse(req.params);
      const image = await platformImage(sql, id);
      const rows = await sql`
        delete from lab_node_image_holds h using lab_image_versions v
        where v.id = h.version_id and v.image_id = ${id} and v.number = ${number} and h.node_id = ${nodeId}
          and h.build_ok = false
        returning 1`;
      if (!rows.length)
        throw new AuthError(409, "lab_image_held_not_failed", "that node has no failed build of this held version");
      await auth.audit(staff, "lab_image_held_retry", { id, key: image.key, node: nodeId, number }, req.ip);
      return view(sql);
    },
  );

  // Archived: no new versions or nodes; only once no node is to have it any more. Back again, as it was.
  app.post<{ Params: { id: string } }>("/api/lab/images/:id/archive", write, async (req) => {
    const staff = staffOf(req);
    const { id } = Id.parse(req.params);
    const { archived } = z.object({ archived: z.boolean() }).parse(req.body);
    const image = await platformImage(sql, id);
    if (archived) {
      const [used] = await sql`select 1 from lab_node_images where image_id = ${id} and wanted_version is not null`;
      if (used) throw new AuthError(409, "lab_image_in_use", "take the image off its nodes first");
    }
    await sql`update lab_images set archived_at = ${archived ? sql`now()` : null} where id = ${id}`;
    await auth.audit(staff, archived ? "lab_image_archived" : "lab_image_unarchived", { id, key: image.key }, req.ip);
    return view(sql);
  });

  // How a node reaches the internet to build (plan E3): empty, directly.
  app.put<{ Params: { id: string } }>("/api/lab/nodes/:id/build-proxy", write, async (req) => {
    const staff = staffOf(req);
    const { id } = Id.parse(req.params);
    const { proxy } = z.object({ proxy: z.string().trim().max(300).nullable() }).parse(req.body);
    const value = proxy || null;
    if (value && !PROXY.test(value))
      throw new AuthError(400, "lab_build_proxy", "a proxy is http://host:port (or https://), nothing else");
    const rows =
      await sql`update lab_nodes set build_proxy = ${value} where id = ${id} and status <> 'removed' returning 1`;
    if (!rows.length) throw new AuthError(404, "not_found", "no such lab node");
    await auth.audit(staff, "lab_node_build_proxy", { id, proxy: value }, req.ip);
    return { ok: true };
  });
}
