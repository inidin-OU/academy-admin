/**
 * The lab environments the course team builds (ADR 0183): their routes, request forms and views. labRoutes
 * (lab.ts) registers them first, with the context it builds once; the other lab routes stay in lab.ts.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AuthError, type Auth } from "./auth.js";
import type { Sql } from "./db.js";
import type { guards } from "./guard.js";
import { ensureImage, resolveNow, unpinned } from "./lab-bases.js";
import { EnvKey, EnvSpec, type EnvResolution } from "./lab-catalog.js";
import { catalogNow } from "./lab-catalog-db.js";
import { buildAgain } from "./lab-catalog-db.js";

/** The path parameter of the lab routes that name one row: a uuid. */
export const Id = z.object({ id: z.uuid() });

/** The body that creates a platform environment: its key, title, description and choice of base and blocks. */
export const CreateEnvironment = z.object({
  key: EnvKey,
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).default(""),
  template: z.boolean().default(false),
  spec: EnvSpec,
});

/** The body that changes an environment's title, description or template flag; its choice changes by version. */
export const ChangeEnvironment = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(2000).optional(),
  template: z.boolean().optional(),
});

/** What labRoutes builds once and hands to each part of the lab routes: the database, the log and the guards. */
export interface LabContext {
  sql: Sql;
  auth: Auth;
  courses: ReturnType<typeof guards>;
  plays: ReturnType<typeof guards>;
  ownProjects: ReturnType<typeof guards>;
  operations: ReturnType<typeof guards>;
}

interface VersionRow {
  id: string;
  version: number;
  spec: EnvSpec;
  resolution: EnvResolution;
  hash: string;
  createdAt: Date;
  imageStatus: string | null;
  imageError: string | null;
  builtAt: Date | null;
}
const versionView = (v: VersionRow) => ({
  id: v.id,
  version: v.version,
  spec: v.spec,
  resolution: v.resolution,
  // A base no active node ran yet when the version was made (the portal pins it at its next refresh, ADR 0020).
  unpinned: unpinned(v.resolution.dockerfile),
  imageStatus: v.imageStatus ?? "pending",
  imageError: v.imageError,
  builtAt: v.builtAt?.toISOString() ?? null,
  createdAt: v.createdAt.toISOString(),
});
const versionsOf = (sql: Sql, id: string) => sql<VersionRow[]>`
    select v.id, v.version, v.spec, v.resolution, v.hash, v.created_at, i.status as image_status, i.error as image_error, i.built_at
    from lab_environment_versions v left join lab_environment_images i on i.hash = v.hash
    where v.environment_id = ${id} order by v.version desc`;
async function environmentView(sql: Sql, id: string) {
  const [env] = await sql<
    {
      id: string;
      tenantId: string | null;
      key: string;
      title: string;
      description: string;
      template: boolean;
      updatedAt: Date;
    }[]
  >`
      select id, tenant_id, key, title, description, template, updated_at from lab_environments where id = ${id} and tenant_id is null`;
  if (!env) throw new AuthError(404, "not_found", "no such environment");
  const versions = await versionsOf(sql, id);
  return {
    ...env,
    updatedAt: env.updatedAt.toISOString(),
    latest: versionView(versions[0]!),
    versions: versions.length,
  };
}

/** The environments' catalog, the resolving of a choice, the list and the creating of an environment. */
export function registerEnvironments(app: FastifyInstance, ctx: LabContext) {
  const { sql, auth, courses } = ctx;
  app.get("/api/lab/environments/catalog", courses.read, async () => ({ catalog: await catalogNow(sql) }));

  // What a choice turns into, before it is saved: its description, its image's recipe and its size.
  app.post("/api/lab/environments/resolve", courses.read, async (req) => ({
    resolution: await resolveNow(sql, z.object({ spec: EnvSpec }).parse(req.body).spec),
  }));

  app.get("/api/lab/environments", courses.read, async () => {
    const rows = await sql<
      { id: string }[]
    >`select id from lab_environments where tenant_id is null order by template desc, title`;
    return { environments: await Promise.all(rows.map((r) => environmentView(sql, r.id))) };
  });

  app.post("/api/lab/environments", courses.write, async (req, reply) => {
    const body = CreateEnvironment.parse(req.body);
    const resolution = await resolveNow(sql, body.spec);
    const id = await sql.begin(async (tx) => {
      const [env] = await tx<{ id: string }[]>`
        insert into lab_environments (tenant_id, key, title, description, template, created_by)
        values (null, ${body.key}, ${body.title}, ${body.description}, ${body.template}, null)
        on conflict do nothing returning id`;
      if (!env) throw new AuthError(409, "env_key_taken", `there is an environment ${body.key} already`);
      await tx`insert into lab_environment_versions (environment_id, version, spec, resolution, hash)
        values (${env.id}, 1, ${tx.json(body.spec as never)}, ${tx.json(resolution as never)}, ${resolution.hash})`;
      await ensureImage(tx as unknown as Sql, resolution);
      return env.id;
    });
    await auth.audit(
      req.staff!.id,
      "lab_environment_created",
      { id, key: body.key, base: body.spec.base, blocks: body.spec.blocks },
      req.ip,
    );
    return reply.code(201).send({ environment: await environmentView(sql, id) });
  });
}

/** One environment: reading and changing it, its versions, a new version and building its image again. */
export function registerEnvironmentVersions(app: FastifyInstance, ctx: LabContext) {
  const { sql, auth, courses } = ctx;
  app.get<{ Params: { id: string } }>("/api/lab/environments/:id", courses.read, async (req) => ({
    environment: await environmentView(sql, Id.parse(req.params).id),
  }));

  app.patch<{ Params: { id: string } }>("/api/lab/environments/:id", courses.write, async (req) => {
    const { id } = Id.parse(req.params);
    const body = ChangeEnvironment.parse(req.body);
    const [row] = await sql`
      update lab_environments set title = coalesce(${body.title ?? null}, title), description = coalesce(${body.description ?? null}, description),
        template = coalesce(${body.template ?? null}, template), updated_at = now()
      where id = ${id} and tenant_id is null returning id`;
    if (!row) throw new AuthError(404, "not_found", "no such environment");
    await auth.audit(req.staff!.id, "lab_environment_changed", { id, changed: Object.keys(body) }, req.ip);
    return { environment: await environmentView(sql, id) };
  });

  app.get<{ Params: { id: string } }>("/api/lab/environments/:id/versions", courses.read, async (req) => {
    const { id } = Id.parse(req.params);
    await environmentView(sql, id);
    return { versions: (await versionsOf(sql, id)).map(versionView) };
  });

  // A changed choice is a new version: courses that pinned an earlier one keep it.
  app.post<{ Params: { id: string } }>("/api/lab/environments/:id/versions", courses.write, async (req, reply) => {
    const { id } = Id.parse(req.params);
    const { spec } = z.object({ spec: EnvSpec }).parse(req.body);
    const resolution = await resolveNow(sql, spec);
    const { version, created } = await sql.begin(async (tx) => {
      const [env] = await tx<
        { id: string }[]
      >`select id from lab_environments where id = ${id} and tenant_id is null for update`;
      if (!env) throw new AuthError(404, "not_found", "no such environment");
      const [latest] = await tx<
        { version: number; hash: string }[]
      >`select version, hash from lab_environment_versions where environment_id = ${id} order by version desc limit 1`;
      if (latest?.hash === resolution.hash) return { version: latest.version, created: false };
      const next = (latest?.version ?? 0) + 1;
      await tx`insert into lab_environment_versions (environment_id, version, spec, resolution, hash)
        values (${id}, ${next}, ${tx.json(spec as never)}, ${tx.json(resolution as never)}, ${resolution.hash})`;
      await tx`update lab_environments set updated_at = now() where id = ${id}`;
      await ensureImage(tx as unknown as Sql, resolution);
      return { version: next, created: true };
    });
    if (created)
      await auth.audit(
        req.staff!.id,
        "lab_environment_version_added",
        { id, version, base: spec.base, blocks: spec.blocks },
        req.ip,
      );
    return reply.code(created ? 201 : 200).send({ environment: await environmentView(sql, id), created });
  });

  // The image is built by a node; after a failure the course team asks for it again.
  app.post<{ Params: { id: string } }>("/api/lab/environments/:id/build", courses.write, async (req) => {
    const { id } = Id.parse(req.params);
    const { force } = z.object({ force: z.boolean().default(false) }).parse(req.body ?? {});
    const [latest] = await sql<{ hash: string; status: string }[]>`
      select v.hash, i.status from lab_environment_versions v join lab_environment_images i on i.hash = v.hash
      join lab_environments e on e.id = v.environment_id and e.tenant_id is null
      where v.environment_id = ${id} order by v.version desc limit 1`;
    if (!latest) throw new AuthError(404, "not_found", "no such environment");
    if (latest.status === "ready" && !force)
      throw new AuthError(409, "env_image_ready", "the image is built; rebuild it only on purpose (force)");
    if (latest.status !== "building" && latest.status !== "pending") await buildAgain(sql, latest.hash);
    await auth.audit(req.staff!.id, "lab_environment_rebuild", { id, force }, req.ip);
    return { environment: await environmentView(sql, id) };
  });
}
