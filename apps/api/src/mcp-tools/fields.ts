/** The fields and texts the console's MCP tools share. */
import { z } from "zod";
import * as privacy from "../privacy.js";
import { id } from "../mcp-tool-kit.js";

export const aiCost = z
  .literal(true)
  .describe(
    "Must be true: this spends the platform's AI or search budget. Tell the user the cap and ask before setting it.",
  );
export const withId = (what: string) => z.object({ id: id(what) });
export const kit = withId("Topic kit");
export const SHOW_FIRST = "Show the person the exact text and send it only after they agreed.";
/** The purpose every tool about a person states (privacy.ts): it goes into the console's log. */
export const ACCESS = privacy.AccessFields;
/** The purpose as the reading routes take it: request headers, never the query string. */
export const ACCESS_HEADERS: Record<string, string> = { ...privacy.ACCESS_HEADERS };
export const SEARCH_HEADERS: Record<string, string> = { ...ACCESS_HEADERS, q: privacy.SEARCH_HEADER };
/** Only the term as a header: lists that need no purpose (ADR 0022). */
export const SEARCH_ONLY: Record<string, string> = { q: privacy.SEARCH_HEADER };
export const WHY = " State the purpose (accessPurpose, a ticket number or accessNote): the console's log keeps it.";
