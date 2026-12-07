/** A topic itself and its blocks with their versions, which reviewers approve, judge or block. */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  ArchiveKitTopicRequest,
  BlockKitVersionRequest,
  CreateKitVersionRequest,
  JudgeKitClaimsRequest,
  SaveKitBlockRequest,
  SaveKitCompetenciesRequest,
  UpdateKitTopicRequest,
  UpdateKitVersionRequest,
} from "../kits-catalog.js";
import * as store from "../kits-store.js";
import { IdParams, KeyParams, type KitsContext } from "./context.js";

/** A topic: its view, its changes, archiving, deleting and its competencies. */
export function topicRoutes(app: FastifyInstance, c: KitsContext) {
  const { sql, read, write, log, own, topic, p } = c;

  // ── A topic ──

  app.get(`${p}/:id`, read, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    return topic(id);
  });

  app.patch(`${p}/:id`, write, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    const body = UpdateKitTopicRequest.parse(req.body);
    await store.updateTopic(sql, id, body);
    await log(req, "kit_topic_changed", { topic: id, changed: Object.keys(body) });
    return topic(id);
  });

  // Out of the list or back; deleting takes everything in it, not while the factory works on it.
  app.post(`${p}/:id/archive`, write, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    const { archived } = ArchiveKitTopicRequest.parse(req.body);
    await store.archiveTopic(sql, id, archived);
    await log(req, archived ? "kit_topic_archived" : "kit_topic_restored", { topic: id });
    return topic(id);
  });

  app.delete(`${p}/:id`, write, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    const gone = await store.deleteTopic(sql, id);
    await log(req, "kit_topic_deleted", { topic: id, ...gone });
    return reply.code(204).send();
  });

  app.put(`${p}/:id/competencies`, write, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("topic", id);
    const { competencies } = SaveKitCompetenciesRequest.parse(req.body);
    await store.saveCompetencies(sql, id, competencies);
    await log(req, "kit_competencies_saved", { topic: id, count: competencies.length });
    return topic(id);
  });
}

/** A topic's blocks and their versions. */
export function blockRoutes(app: FastifyInstance, c: KitsContext) {
  const { sql, read, write, decide, log, own, p } = c;

  // ── Blocks and their versions ──

  app.put(`${p}/:id/blocks/:key`, write, async (req) => {
    const { id, key } = KeyParams.parse(req.params);
    await own("topic", id);
    await store.saveBlock(sql, id, key, SaveKitBlockRequest.parse(req.body));
    await log(req, "kit_block_saved", { topic: id, block: key });
    return { block: await store.blockView(sql, id, key) };
  });

  app.get(`${p}/:id/blocks/:key`, read, async (req) => {
    const { id, key } = KeyParams.parse(req.params);
    await own("topic", id);
    return { block: await store.blockView(sql, id, key) };
  });

  app.post(`${p}/:id/blocks/:key/versions`, write, async (req, reply) => {
    const { id, key } = KeyParams.parse(req.params);
    await own("topic", id);
    const body = CreateKitVersionRequest.parse(req.body);
    const versionId = await store.createVersion(sql, id, key, body);
    await log(req, "kit_version_created", { version: versionId, block: key, variant: body.variant });
    return reply.code(201).send({ version: await store.versionView(sql, versionId) });
  });

  app.get(`${p}/versions/:id`, read, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("version", id);
    return { version: await store.versionView(sql, id) };
  });

  app.put(`${p}/versions/:id`, write, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("version", id);
    await store.updateVersion(sql, id, UpdateKitVersionRequest.parse(req.body));
    await log(req, "kit_version_changed", { version: id });
    return { version: await store.versionView(sql, id) };
  });

  app.delete(`${p}/versions/:id`, write, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    await own("version", id);
    await store.deleteVersion(sql, id);
    await log(req, "kit_version_deleted", { version: id });
    return reply.code(204).send();
  });

  app.post(`${p}/versions/:id/approve`, decide, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("version", id);
    // A thinner version than the approved one only with a reason (portal ADR 0406).
    const { acceptThinner } = z
      .object({ acceptThinner: z.string().trim().min(1).max(1000).optional() })
      .parse(req.body ?? {});
    await store.approveVersion(sql, id, acceptThinner);
    await log(req, "kit_version_approved", { version: id, ...(acceptThinner ? { acceptThinner } : {}) });
    return { version: await store.versionView(sql, id) };
  });

  // A reviewer judges the claims the factory couldn't prove (portal ADR 0414).
  app.post(`${p}/versions/:id/claims`, decide, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("version", id);
    const { verdicts } = JudgeKitClaimsRequest.parse(req.body);
    await store.judgeClaims(sql, id, verdicts);
    await log(req, "kit_claims_judged", {
      version: id,
      confirmed: verdicts.filter((v) => v.verdict === "confirmed").map((v) => v.key),
      wrong: verdicts.filter((v) => v.verdict === "wrong").map((v) => v.key),
    });
    return { version: await store.versionView(sql, id) };
  });

  app.post(`${p}/versions/:id/block`, decide, async (req) => {
    const { id } = IdParams.parse(req.params);
    await own("version", id);
    const { reason } = BlockKitVersionRequest.parse(req.body);
    const { compositions } = await store.blockVersion(sql, id, reason);
    await log(req, "kit_version_blocked", { version: id, reason, compositions: compositions.length });
    return { version: await store.versionView(sql, id), compositions };
  });
}
