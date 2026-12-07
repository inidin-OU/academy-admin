/** The block factory: its jobs for a topic, the course at a glance, and halting, finishing or funding it. */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  ResumeKitJobRequest,
  SetKitBudgetRequest,
  SetKitPausedRequest,
  StartKitJobRequest,
  StartKitJobsRequest,
} from "../kits-catalog.js";
import { finishModule, letBlockGoOn, setTopicBudget, setTopicPaused, topicOverview } from "../kits-overview.js";
import * as store from "../kits-store.js";
import { IdParams, KeyParams, type KitsContext } from "./context.js";

/** The block factory's jobs and the course's overview, pause and budget. */
export function factoryRoutes(app: FastifyInstance, c: KitsContext) {
  const { sql, read, write, log, own, p } = c;

  // ── The block factory ──

  app.post(`${p}/:id/blocks/:key/jobs`, write, async (req, reply) => {
    const { id, key } = KeyParams.parse(req.params);
    await own("topic", id);
    const body = StartKitJobRequest.parse(req.body);
    const jobId = await store.startKitJob(sql, id, key, body);
    await log(req, "kit_job_started", {
      job: jobId,
      block: key,
      kind: body.kind,
      costCap: body.costCap,
      sources: body.sourceUrls.length,
    });
    return reply.code(201).send({ job: await store.kitJob(sql, jobId) });
  });

  app.post(`${p}/:id/jobs`, write, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    const body = StartKitJobsRequest.parse(req.body);
    const done = await store.startKitJobs(sql, id, body);
    await log(req, "kit_jobs_started", {
      topic: id,
      kind: body.kind,
      blocks: done.started.length,
      costCap: body.costCap,
    });
    return reply.code(201).send(done);
  });

  // The course at a glance: phase, what runs now, progress, time left, budget and what waits for a person (portal ADR 0410).
  app.get(`${p}/:id/overview`, read, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    return { overview: await topicOverview(sql, id) };
  });

  // Halts everything of a course at once, or lets it go on where it stopped (portal ADR 0411).
  // One module complete, first in line.
  app.post(`${p}/:id/modules/:key/finish`, write, async (req) => {
    const { id, key } = KeyParams.parse(req.params);
    await own("topic", id);
    const done = await finishModule(sql, id, key);
    await log(req, "kit_module_finish", { topic: id, module: key, ...done });
    return { done, overview: await topicOverview(sql, id) };
  });

  // One block stopped at a cost limit goes on with this much more, the course's budget aside.
  app.post(`${p}/:id/blocks/:key/go-on`, write, async (req) => {
    const { id, key } = KeyParams.parse(req.params);
    await own("topic", id);
    const { more } = z.object({ more: z.number().min(0.5).max(20) }).parse(req.body);
    await letBlockGoOn(sql, id, key, more);
    await log(req, "kit_block_go_on", { topic: id, block: key, more });
    return { overview: await topicOverview(sql, id) };
  });

  app.put(`${p}/:id/pause`, write, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    const { paused } = SetKitPausedRequest.parse(req.body);
    await setTopicPaused(sql, id, paused);
    await log(req, paused ? "kit_paused" : "kit_resumed", { topic: id });
    return { overview: await topicOverview(sql, id) };
  });

  // What the whole course may spend; raised, the jobs waiting at a cost limit go on.
  app.put(`${p}/:id/budget`, write, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    const { budget } = SetKitBudgetRequest.parse(req.body);
    const done = await setTopicBudget(sql, id, budget);
    await log(req, "kit_budget_set", { topic: id, budget, resumed: done.resumed });
    return { ...done, overview: await topicOverview(sql, id) };
  });

  app.get(`${p}/:id/jobs`, read, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    return { jobs: await store.kitJobs(sql, id) };
  });

  app.get(`${p}/jobs/:id`, read, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("job", id);
    return { job: await store.kitJob(sql, id) };
  });

  app.post(`${p}/jobs/:id/resume`, write, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("job", id);
    const { costCap } = ResumeKitJobRequest.parse(req.body);
    await store.resumeKitJob(sql, id, costCap);
    await log(req, "kit_job_resumed", { job: id, costCap });
    return { job: await store.kitJob(sql, id) };
  });
}
