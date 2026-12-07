import { z } from "zod";
import * as aiOutages from "./ai-outages.js";
import type { ToolSpec } from "./mcp-tool-kit.js";

/** The tools of the platform's AI logs: fallbacks per model and total outages of a chain (the rules are mcp-tools.ts's). */
export const AI_LOG_TOOLS: readonly ToolSpec[] = [
  {
    name: "platform_ai_fallbacks",
    title: "The platform's AI fallbacks per model and reason",
    method: "GET",
    path: "/api/ai/fallbacks",
    input: z.object({ days: z.number().int().min(1).max(90).optional().describe("How many days back (default 30)") }),
    query: ["days"],
    description:
      "How often one of the platform's AI models was given up and the next model of the task answered, over the last days counted from midnight in the platform's time: per provider, model and reason code (stream_stalled:<phase>, call_timeout:<phase>, http_<status>, rate_limited, no_credit, paused, invalid_output, network, error), with the period's calls and how many fell back. Only the platform's own providers; no content.",
  },
  {
    name: "platform_ai_outages",
    title: "Total outages of the platform's AI chains",
    method: "GET",
    path: "/api/logs/ai-outages",
    input: aiOutages.OutageQuery,
    query: ["days", "purpose", "vendor", "code", "before", "limit"],
    description:
      "When every model of a task of the platform failed (portal ADR 0547): per minute, task and chain, which models were given up and why (codes like http_529, no_credit, network, call_timeout:total) and how often. Codes only, no person, no content; organisations' own chains are never here.",
  },
];
