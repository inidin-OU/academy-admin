/**
 * The console's texts. English only for now (ADR 0261); another language is another catalogue.
 * The texts live in parts of a few neighbouring pages each; this file puts them together in one fixed order,
 * which is the catalogue's key order. A new page's texts go into the part of its neighbours.
 */
import { accountsTexts } from "./accounts";
import { aiTexts } from "./ai";
import { betaLegalTexts } from "./beta-legal";
import { errorsTexts } from "./errors";
import { financeTexts } from "./finance";
import { kitsReaderTexts } from "./kits-reader";
import { kitsWorkTexts } from "./kits-work";
import { knowledgeTexts } from "./knowledge";
import { labTexts } from "./lab";
import { labImagesTexts } from "./lab-images";
import { mailLogTexts } from "./mail-log";
import { maintenanceTexts } from "./maintenance";
import { marketplaceTexts } from "./marketplace";
import { mascotOperatorTexts } from "./mascot-operator";
import { moderationTexts } from "./moderation";
import { opsEventsTexts } from "./ops-events";
import { organisationsTexts } from "./organisations";
import { overviewTexts } from "./overview";
import { payoutsTexts } from "./payouts";
import { privacyTexts } from "./privacy";
import { serverTexts } from "./server";
import { serverLogsTexts } from "./server-logs";
import { serverPqTexts } from "./server-pq";
import { serverUpdatesTexts } from "./server-updates";
import { settingsTexts } from "./settings";
import { siteAssistantTexts } from "./site-assistant";
import { startTexts } from "./start";

const en = {
  ...startTexts,
  ...overviewTexts,
  ...serverTexts,
  ...serverUpdatesTexts,
  ...serverLogsTexts,
  ...serverPqTexts,
  ...opsEventsTexts,
  ...mailLogTexts,
  ...organisationsTexts,
  ...settingsTexts,
  ...mascotOperatorTexts,
  ...betaLegalTexts,
  ...maintenanceTexts,
  ...labTexts,
  kits: { ...kitsReaderTexts, ...kitsWorkTexts },
  ...knowledgeTexts,
  ...privacyTexts,
  ...accountsTexts,
  ...moderationTexts,
  ...labImagesTexts,
  ...aiTexts,
  ...siteAssistantTexts,
  ...financeTexts,
  ...marketplaceTexts,
  ...payoutsTexts,
  ...errorsTexts,
};

export default en;
/** The catalogue's shape: every text the console has, by its key path. */
export type Messages = typeof en;
