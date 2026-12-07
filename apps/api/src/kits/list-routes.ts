/**
 * The topics' list and the views across all the platform's topics: every factory job, the shared register
 * of sources, and the platform's own files for it.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { AuthError } from "../auth.js";
import { ApproveKitSourceRequest, CreateKitTopicRequest } from "../kits-catalog.js";
import * as store from "../kits-store.js";
import { answer, ask, wait, WAIT_MS } from "../platform-jobs.js";
import { IdParams, type KitsContext } from "./context.js";
import { JobsQuery, KIT_FILE_MAX, KitFileQuery, RegisterQuery } from "./queries.js";

/** The topics' list, a new topic, every job and the shared register. */
export function listRoutes(app: FastifyInstance, c: KitsContext) {
  const { sql, read, write, log, topic, p } = c;

  app.get(p, read, async () => ({ topics: await store.topicSummaries(sql) }));

  app.post(p, write, async (req, reply) => {
    const body = CreateKitTopicRequest.parse(req.body);
    const id = await store.createTopic(sql, body);
    await log(req, "kit_topic_created", { topic: id, key: body.key });
    return reply.code(201).send(await topic(id));
  });

  // ── Across the platform's topics (console views) ──

  app.get(`${p}/jobs`, read, async (req) => {
    const { status } = JobsQuery.parse(req.query);
    return {
      jobs: await store.allKitJobs(
        sql,
        status === "active" ? ["queued", "running", "waiting"] : status ? [status] : null,
      ),
    };
  });

  app.get(`${p}/sources`, read, async (req) => store.registerView(sql, RegisterQuery.parse(req.query).status ?? null));

  // A person lets a source in and answers for it: no check, their confirmation and words are kept.
  app.post(`${p}/sources`, write, async (req) => {
    const body = ApproveKitSourceRequest.parse(req.body);
    const id = await store.approveSource(sql, { url: body.url, title: body.title ?? null }, body.basis);
    if (!id) throw new AuthError(400, "kit_source_address", "only http and https addresses");
    await log(req, "kit_source_approved", { source: id, url: body.url, basis: body.basis });
    return { id };
  });
}

/** The platform's own files for the register, and a source withdrawn from it. */
export function fileRoutes(app: FastifyInstance, c: KitsContext) {
  const { sql, write, log, own, p } = c;

  // The platform's own files (portal ADR 0404): the bytes go to the portal as a platform job, which reads,
  // checks and seals them and deletes the file; the console keeps nothing of it.
  app.register(async (scope) => {
    scope.addContentTypeParser(
      "application/octet-stream",
      { parseAs: "buffer", bodyLimit: KIT_FILE_MAX + 1 },
      (_req: FastifyRequest, body: Buffer, done: (err: null, body: Buffer) => void) => done(null, body),
    );
    scope.post(`${p}/files`, { ...write, bodyLimit: KIT_FILE_MAX + 1 }, async (req, reply) => {
      // The person's words go as headers, never in the address the access log keeps.
      const header = (name: string) => {
        const v = req.headers[name];
        if (typeof v !== "string" || !v) return undefined;
        try {
          return decodeURIComponent(v);
        } catch {
          // A broken percent sign is the sender's mistake, not the server's.
          throw new AuthError(400, "validation_failed", `${name}: not readable as URI-encoded text`);
        }
      };
      const q = KitFileQuery.parse({
        ...(req.query as object),
        declaration: header("x-kit-declaration"),
        licenceProof: header("x-kit-licence-proof"),
      });
      const bytes = req.body;
      if (!Buffer.isBuffer(bytes) || !bytes.length)
        throw new AuthError(400, "kit_file_empty", "send the file's bytes as application/octet-stream");
      if (q.topicId) await own("topic", q.topicId);
      if (q.replaces) await own("source", q.replaces);
      const payload = {
        name: q.name,
        ...(q.title ? { title: q.title } : {}),
        origin: q.origin,
        confirmed: q.confirmed,
        ...(q.origin !== "licensed_analysis" ? { declaration: q.declaration } : {}),
        ...(q.origin === "licensed_permanent" ? { licenceProof: q.licenceProof } : {}),
        ...(q.topicId ? { topicId: q.topicId } : {}),
        ...(q.replaces ? { replaces: q.replaces } : {}),
      };
      const id = await ask(sql, "kit_source_file", payload, req.staff!, bytes);
      await log(req, "kit_source_file_uploaded", {
        name: q.name,
        bytes: bytes.length,
        origin: q.origin,
        declaration: q.declaration ?? null,
        licenceProof: q.licenceProof ?? null,
        topic: q.topicId ?? null,
        replaces: q.replaces ?? null,
        job: id,
      });
      const out = answer(await wait(sql, id, WAIT_MS));
      return reply.code(out.status).send(out.body);
    });
  });

  app.post(`${p}/sources/:id/withdraw`, write, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    await own("source", id);
    const row = await store.withdrawSource(sql, id);
    if (!row) throw new AuthError(404, "not_found", "source not found");
    await log(req, "kit_source_withdrawn", { source: id, url: row.url });
    return reply.code(204).send();
  });
}
