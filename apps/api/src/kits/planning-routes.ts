/**
 * Course planning, step mode and research; a topic's sources and the scout; its translations; and a job
 * retried, made into a draft course or cancelled.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AuthError } from "../auth.js";
import {
  AddKitGivenSourceRequest,
  RetryKitJobRequest,
  ReturnKitStepRequest,
  StartKitPlanRequest,
  StartKitScoutRequest,
  StartKitTranslationRequest,
} from "../kits-catalog.js";
import * as store from "../kits-store.js";
import { answer, askOnce, wait, WAIT_MS } from "../platform-jobs.js";
import { IdParams, type KitsContext } from "./context.js";

/** The course plan, a step approved or returned, the research, the topic's sources and the scout. */
export function planningRoutes(app: FastifyInstance, c: KitsContext) {
  const { sql, read, write, log, own, p } = c;

  // ── Course planning, step mode and research ──

  app.post(`${p}/:id/plan`, write, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    const body = StartKitPlanRequest.parse(req.body);
    const jobId = await store.startKitPlan(sql, id, body);
    await log(req, "kit_plan_started", {
      job: jobId,
      hours: body.hours,
      targetLevel: body.targetLevel,
      stepwise: body.stepwise,
      costCap: body.costCap,
    });
    return reply.code(201).send({ job: await store.kitJob(sql, jobId) });
  });

  app.post(`${p}/jobs/:id/approve`, write, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("job", id);
    await store.approveKitStep(sql, id);
    await log(req, "kit_step_approved", { job: id });
    return { job: await store.kitJob(sql, id) };
  });

  app.post(`${p}/jobs/:id/return`, write, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("job", id);
    const { feedback } = ReturnKitStepRequest.parse(req.body);
    await store.returnKitStep(sql, id, feedback);
    await log(req, "kit_step_returned", { job: id });
    return { job: await store.kitJob(sql, id) };
  });

  app.get(`${p}/:id/research`, read, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    return { research: await store.topicResearch(sql, id) };
  });

  // The source register and the module catalogue: what a topic's sources are, who let them in, and what its approved blocks rest on.
  app.get(`${p}/:id/sources`, read, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    return store.topicSources(sql, id);
  });

  // A source a person gives the topic to build the course from: let in on their word, no check.
  app.post(`${p}/:id/given`, write, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    const body = AddKitGivenSourceRequest.parse(req.body);
    const sourceId = await store.addGivenSource(sql, id, body);
    if (!sourceId) throw new AuthError(400, "kit_source_address", "only http and https addresses");
    await log(req, "kit_source_given", {
      topic: id,
      url: body.url,
      scope: body.scope,
      basis: body.basis,
      source: sourceId,
    });
    return store.topicSources(sql, id);
  });

  app.delete(`${p}/:id/given/:sourceId`, write, async (req) => {
    const { id, sourceId } = z.object({ id: z.uuid(), sourceId: z.uuid() }).parse(req.params);
    await own("topic", id);
    if (!(await store.removeGivenSource(sql, id, sourceId)))
      throw new AuthError(404, "not_found", "given source not found");
    await log(req, "kit_source_given_removed", { topic: id, source: sourceId });
    return store.topicSources(sql, id);
  });

  // The source agent scouts the topic now.
  app.post(`${p}/:id/scout`, write, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    const body = StartKitScoutRequest.parse(req.body ?? {});
    const jobId = await store.startKitScout(sql, id, body.costCap);
    await log(req, "kit_scout_started", { topic: id, job: jobId, costCap: body.costCap });
    return reply.code(201).send({ job: await store.kitJob(sql, jobId) });
  });
}

/** A topic's translations, a job retried, a draft course from the topic, and a job cancelled. */
export function translationRoutes(app: FastifyInstance, c: KitsContext) {
  const { sql, config, read, write, log, own, p } = c;

  // A topic in other languages: where each language stands, and a translation job for one.
  app.get(`${p}/:id/translations`, read, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    return store.translationsView(sql, id);
  });

  app.post(`${p}/:id/translations`, write, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    const body = StartKitTranslationRequest.parse(req.body ?? {});
    const jobId = await store.startKitTranslation(sql, id, body);
    await log(req, "kit_translation_started", {
      topic: id,
      job: jobId,
      language: body.language,
      costCap: body.costCap,
    });
    return reply.code(201).send({ job: await store.kitJob(sql, jobId) });
  });

  app.post(`${p}/jobs/:id/retry`, write, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("job", id);
    const { stage } = RetryKitJobRequest.parse(req.body ?? {});
    const done = await store.retryKitJob(sql, id, stage);
    await log(req, "kit_job_retried", { job: id, stage: done.stage });
    return { job: await store.kitJob(sql, id) };
  });

  // A draft course from the topic's approved blocks, in the platform's own academy.
  app.post(`${p}/:id/course`, write, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    const made = await store.courseFromKit(sql, id, await store.platformAcademy(sql, config.portalCellId));
    await log(req, "kit_course_made", {
      topic: id,
      course: made.courseId,
      lessons: made.lessons,
      skipped: made.skipped,
    });
    return reply.code(201).send(made);
  });

  app.post(`${p}/jobs/:id/cancel`, write, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    await own("job", id);
    // A person's order: the portal cancels it with its refund and notice (a platform job), once.
    if ((await store.cancellable(sql, id)).kind === "order") {
      // It refunds the person and tells them: only on purpose.
      if ((req.body as { confirm?: unknown } | undefined)?.confirm !== true)
        throw new AuthError(400, "order_cancel_unconfirmed", "cancelling a person's order needs confirm: true");
      const job = await askOnce(sql, "kit_order_cancel", {
        field: "jobId",
        value: id,
        staff: req.staff!,
        busy: new AuthError(409, "kit_order_cancel_pending", "the portal is cancelling this order already"),
      });
      await log(req, "kit_order_cancel_asked", { job: id, platformJob: job });
      const out = answer(await wait(sql, job, WAIT_MS));
      return reply.code(out.status).send({ job: await store.kitJob(sql, id), cancel: out.body.job });
    }
    await store.cancelKitJob(sql, id);
    await log(req, "kit_job_cancelled", { job: id });
    return { job: await store.kitJob(sql, id) };
  });
}
