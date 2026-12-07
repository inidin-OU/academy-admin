/** A topic's module and project templates, a project's learning path and the courses composed from it. */
import type { FastifyInstance } from "fastify";
import {
  ComposeKitCourseRequest,
  SaveKitModuleRequest,
  SaveKitProjectRequest,
  StartKitPathRequest,
} from "../kits-catalog.js";
import * as store from "../kits-store.js";
import { IdParams, KeyParams, type KitsContext } from "./context.js";

/** Module and project templates, paths, the lab environment and compositions. */
export function templateRoutes(app: FastifyInstance, c: KitsContext) {
  const { sql, read, write, decide, log, own, topic, p } = c;

  // ── Module templates ──

  app.put(`${p}/:id/modules/:key`, write, async (req) => {
    const { id, key } = KeyParams.parse(req.params);
    await own("topic", id);
    await store.saveModule(sql, id, key, SaveKitModuleRequest.parse(req.body));
    await log(req, "kit_module_saved", { topic: id, module: key });
    return topic(id);
  });

  app.delete(`${p}/:id/modules/:key`, write, async (req) => {
    const { id, key } = KeyParams.parse(req.params);
    await own("topic", id);
    await store.deleteModule(sql, id, key);
    await log(req, "kit_module_deleted", { topic: id, module: key });
    return topic(id);
  });

  // ── Project templates and their compositions ──

  app.put(`${p}/:id/projects/:key`, write, async (req) => {
    const { id, key } = KeyParams.parse(req.params);
    await own("topic", id);
    await store.saveProject(sql, id, key, SaveKitProjectRequest.parse(req.body));
    await log(req, "kit_project_saved", { topic: id, project: key });
    return { project: await store.projectView(sql, id, key) };
  });

  app.get(`${p}/:id/projects/:key`, read, async (req) => {
    const { id, key } = KeyParams.parse(req.params);
    await own("topic", id);
    return { project: await store.projectView(sql, id, key) };
  });

  app.post(`${p}/:id/projects/:key/approve`, decide, async (req) => {
    const { id, key } = KeyParams.parse(req.params);
    await own("topic", id);
    await store.approveProject(sql, id, key);
    await log(req, "kit_project_approved", { topic: id, project: key });
    return { project: await store.projectView(sql, id, key) };
  });

  app.post(`${p}/:id/paths`, write, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    const body = StartKitPathRequest.parse(req.body);
    const jobId = await store.startKitPath(sql, id, body);
    await log(req, "kit_path_started", {
      job: jobId,
      project: body.projectKey,
      costCap: body.costCap,
      stepwise: body.stepwise,
    });
    return reply.code(201).send({ job: await store.kitJob(sql, jobId) });
  });

  app.post(`${p}/:id/environment-from-design`, write, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    const { created } = await store.environmentFromDesign(sql, id);
    const view = await store.topicView(sql, id);
    await log(req, "kit_environment_set", { topic: id, environment: view.labEnvironment?.key ?? null, created });
    return { topic: view, created };
  });

  app.post(`${p}/:id/projects/:key/compositions`, write, async (req, reply) => {
    const { id, key } = KeyParams.parse(req.params);
    await own("topic", id);
    const { items, language, translate, costCap } = ComposeKitCourseRequest.parse(req.body);
    // In a language the topic isn't translated into yet: a translation job first, which composes it.
    const made =
      translate && language
        ? await store.composeInLanguage(sql, id, key, { items, language, costCap })
        : { compositionId: await store.composeCourse(sql, id, key, items, language) };
    if ("jobId" in made) {
      await log(req, "kit_translation_started", { topic: id, job: made.jobId, language, costCap, compose: key });
      return reply.code(202).send({ job: await store.kitJob(sql, made.jobId) });
    }
    await log(req, "kit_composition_pinned", {
      composition: made.compositionId,
      project: key,
      items: items.length,
      language: language ?? null,
    });
    return reply.code(201).send({ composition: await store.compositionView(sql, made.compositionId) });
  });

  app.get(`${p}/compositions/:id`, read, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("composition", id);
    return { composition: await store.compositionView(sql, id) };
  });
}
