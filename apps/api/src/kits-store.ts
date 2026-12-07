/*
 * The topic kits' store as the console works with it, from the portal's kits/store.ts, factory.ts
 * (its job rows, not the worker), sources.ts, given.ts, research.ts, translate.ts and course.ts.
 * Only database work, and only the platform's own topics (tenant_id null): an organisation's topic,
 * its jobs, versions, compositions and register entries are never reached (inScope). The portal's
 * course factory runs the jobs in its own workers; here a job is queued, approved, sent back,
 * resumed, retried or cancelled exactly as the portal's routes do it. Who acted is in the console's
 * log; the portal's actor columns stay empty (the platform team aren't portal accounts).
 *
 * The parts are in kits-store/, one file per section; this file is what the rest imports.
 */

import type { Sql } from "./db.js";
import { composeInLanguageWith, type ComposeOrder } from "./kits-store/languages.js";

export { inScope, type KitThing } from "./kits-store/scope.js";
export {
  archiveTopic,
  createTopic,
  deleteTopic,
  environmentFromDesign,
  type TopicChange,
  topicSummaries,
  updateTopic,
} from "./kits-store/topics.js";
export { saveCompetencies } from "./kits-store/graph.js";
export {
  approveVersion,
  blockVersion,
  blockView,
  createVersion,
  deleteVersion,
  judgeClaims,
  saveBlock,
  updateVersion,
  versionView,
} from "./kits-store/blocks.js";
export { deleteModule, saveModule } from "./kits-store/module-templates.js";
export { approveProject, projectView, saveProject } from "./kits-store/project-templates.js";
export { composeCourse, compositionView } from "./kits-store/compositions.js";
export { topicView } from "./kits-store/topic-view.js";
export {
  allKitJobs,
  approveKitStep,
  cancelKitJob,
  cancellable,
  kitJob,
  kitJobs,
  resumeKitJob,
  retryKitJob,
  returnKitStep,
  startKitJob,
  startKitJobs,
  startKitPath,
  startKitPlan,
} from "./kits-store/jobs.js";
export { topicResearch } from "./kits-store/research.js";
export {
  addGivenSource,
  approveSource,
  registerView,
  removeGivenSource,
  startKitScout,
  topicSources,
  withdrawSource,
} from "./kits-store/sources.js";
export { startKitTranslation, translationPrices, translationsView, type ComposeOrder } from "./kits-store/languages.js";
export { courseFromKit, platformAcademy } from "./kits-store/draft-course.js";

/** A course in a language: composed right away when the topic is translated into it, else a translation job that composes it at its end. */
export async function composeInLanguage(
  sql: Sql,
  topicId: string,
  projectKey: string,
  order: ComposeOrder,
): Promise<{ compositionId: string } | { jobId: string }> {
  return composeInLanguageWith(sql, topicId, projectKey, order);
}
