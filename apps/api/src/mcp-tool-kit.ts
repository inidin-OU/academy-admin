/** Define typed MCP tools and their shared access and approval rules. */
import { z } from "zod";

/** The parts every MCP tool is made of (mcp-tools.ts has the list and the rules). */
export interface ToolSpec {
  name: string;
  title: string;
  description: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** The console's route, with {placeholders} filled from the input (or from `params`). */
  path: string;
  input: z.ZodObject;
  /** Input fields sent in the query string (never anything personal: see headers). */
  query?: string[];
  /** Input fields sent as request headers, URI-encoded: a search term and the purpose (privacy.ts), which never go in the address. */
  headers?: Record<string, string>;
  /** Path placeholders with a fixed value (e.g. a team action). */
  params?: Record<string, string>;
  /** Fixed body fields (e.g. a confirmation the route itself requires). */
  fixedBody?: Record<string, unknown>;
  /** Irreversible or wide-reaching: the caller must pass confirm: true. */
  dangerous?: boolean;
}

/** A read tool: its route only reads (GET). Everything else needs a write token. */
export const reads = (tool: ToolSpec) => tool.method === "GET";

/** Require a browser-approved grant for high-impact tools and messages sent through support. */
export const needsApproval = (tool: ToolSpec) => Boolean(tool.dangerous) || tool.name === "reply_to_ticket";

/** The route a tool runs, as Fastify knows it ("PUT /api/proxies/:id"). */
export const routeOf = (tool: ToolSpec) => `${tool.method} ${tool.path.replace(/\{(\w+)\}/g, ":$1")}`;

export const id = (what: string) => z.uuid().describe(`${what} id`);
export const confirm = z
  .literal(true)
  .describe(
    "Must be true: this cannot be undone or reaches many people. Tell the user what happens and ask before setting it.",
  );
export const empty = z.object({});
export const NO_SECRETS = "Keys and secrets are entered in the console's pages, never here.";

/** A route's schema as a tool's input: its fields (refinements stay with the route), some left out, some added. */
export function from(
  schema: { shape: Record<string, z.ZodType> },
  extra: Record<string, z.ZodType> = {},
  omit: readonly string[] = [],
): z.ZodObject {
  return z.object({ ...Object.fromEntries(Object.entries(schema.shape).filter(([k]) => !omit.includes(k))), ...extra });
}
