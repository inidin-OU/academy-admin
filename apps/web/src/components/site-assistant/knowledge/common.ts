/** What the knowledge cards share: the view they show, the API's address, a card's props and the line of uses. */
import { t } from "@/lib/i18n";
import type { KnowledgeView } from "@/lib/site-assistant";
import type { Run } from "../shared";

/** The knowledge as the API hands it over. */
export type View = KnowledgeView;
/** The knowledge's address in the API. */
export const K = "/site-assistant/knowledge";

/** A card's props: the view, whether the person may change it, and the call that saves and shows the new view. */
export type Part = { view: View; write: boolean; busy: boolean; run: Run<View>; error?: string | null };

/** How often the assistant used an item in the last days, or nothing when the site did not count. */
export const usedLine = (uses: number | null, days: number) =>
  uses === null ? null : t("siteAssistant.knowledge.used", { count: uses, days });
