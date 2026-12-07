/**
 * The course factory's topic kits in the console: the routes' schemas for the MCP tools and the routes
 * themselves. The parts are in kits/: the shared context, the query forms, and one routes file per section.
 */
import type { FastifyInstance } from "fastify";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import {
  AddKitGivenSourceRequest,
  ApproveKitSourceRequest,
  ArchiveKitTopicRequest,
  BlockKitVersionRequest,
  ComposeKitCourseRequest,
  CreateKitTopicRequest,
  CreateKitVersionRequest,
  JudgeKitClaimsRequest,
  KitKey,
  ResumeKitJobRequest,
  RetryKitJobRequest,
  ReturnKitStepRequest,
  SaveKitBlockRequest,
  SaveKitCompetenciesRequest,
  SaveKitModuleRequest,
  SaveKitProjectRequest,
  SetKitBudgetRequest,
  SetKitPausedRequest,
  StartKitJobRequest,
  StartKitJobsRequest,
  StartKitPathRequest,
  StartKitPlanRequest,
  StartKitScoutRequest,
  StartKitTranslationRequest,
  UpdateKitTopicRequest,
  UpdateKitVersionRequest,
} from "./kits-catalog.js";
import { openKits } from "./kits/context.js";
import { factoryRoutes } from "./kits/factory-routes.js";
import { fileRoutes, listRoutes } from "./kits/list-routes.js";
import { planningRoutes, translationRoutes } from "./kits/planning-routes.js";
import { templateRoutes } from "./kits/template-routes.js";
import { blockRoutes, topicRoutes } from "./kits/topic-routes.js";

/** The routes' schemas, for the MCP tools (mcp-tools.ts). */
export {
  AddKitGivenSourceRequest,
  ApproveKitSourceRequest,
  ArchiveKitTopicRequest,
  BlockKitVersionRequest,
  ComposeKitCourseRequest,
  CreateKitTopicRequest,
  CreateKitVersionRequest,
  JudgeKitClaimsRequest,
  KitKey,
  ResumeKitJobRequest,
  RetryKitJobRequest,
  ReturnKitStepRequest,
  SaveKitBlockRequest,
  SaveKitCompetenciesRequest,
  SaveKitModuleRequest,
  SaveKitProjectRequest,
  SetKitBudgetRequest,
  SetKitPausedRequest,
  StartKitJobRequest,
  StartKitJobsRequest,
  StartKitPathRequest,
  StartKitPlanRequest,
  StartKitScoutRequest,
  StartKitTranslationRequest,
  UpdateKitTopicRequest,
  UpdateKitVersionRequest,
};
export {
  JOB_FILTERS,
  JobsQuery,
  KIT_FILE_MAX,
  KIT_FILE_ORIGINS,
  KitFileQuery,
  REGISTER_STATUSES,
  RegisterQuery,
} from "./kits/queries.js";

/**
 * The course factory's topic kits (the portal's ADR 0179 and after; its kitRoutes at
 * /v1/operator/kits): the content team builds topics, their competency graph, blocks, module and
 * project templates, and queues the factory's jobs; reviewers approve versions and templates and
 * block a version for a critical mistake. Only the platform's own topics: an organisation's topic
 * and everything in it answer 404. The portal's workers do the AI work on the rows written here.
 * Beside the portal's routes: every factory job of the platform's topics, and the shared register.
 */
export function kitRoutes(app: FastifyInstance, db: Db, config: Config) {
  const c = openKits(db, config);
  listRoutes(app, c);
  fileRoutes(app, c);
  topicRoutes(app, c);
  blockRoutes(app, c);
  templateRoutes(app, c);
  factoryRoutes(app, c);
  planningRoutes(app, c);
  translationRoutes(app, c);
}
