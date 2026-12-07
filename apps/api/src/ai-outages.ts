import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { addDaysLocal } from "./time/calendar.js";
import { operationPeriod } from "./time/operation.js";
import { zoneOf } from "./time/zones.js";

/**
 * Logs → AI outages (migration 0041, the portal's ADR 0547): when every model of a task of the platform failed.
 * The portal reports it through its own function; one row per minute, chain and reasons, with how often. Codes
 * only: which models and connections, and why (the codes of the portal's ADR 0546), no person, no content. Read
 * only, by those who read the AI's usage (admin, operations, AI, auditor). An organisation's own chain is never
 * here.
 */

export const OutageQuery = z.object({
  days: z.coerce
    .number()
    .int()
    .min(1)
    .max(90)
    .default(7)
    .describe("Today and how many days before, in the platform's time (default 7)"),
  purpose: z
    .string()
    .regex(/^[a-z][a-z0-9_.]{0,63}$/)
    .optional()
    .describe("Only this task, as the portal names it, e.g. chat.default or speech.lesson"),
  vendor: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,31}$/)
    .optional()
    .describe("Only chains in which a model of this provider failed, e.g. anthropic"),
  code: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,31}(:[a-z_]{1,32})?$/)
    .optional()
    .describe("Only chains in which a model failed for this reason, e.g. http_529 or no_credit"),
  before: z.coerce.number().int().positive().optional().describe("The next page: the id `next` gave"),
  limit: z.coerce.number().int().min(1).max(500).default(100).describe("How many rows (default 100)"),
});
export type OutageQuery = z.infer<typeof OutageQuery>;

/** A model given up in a failed chain, as the portal reports it. */
export interface OutageLink {
  modelId: string;
  connectionId: string;
  vendor: string;
  model: string;
  code: string;
}

export interface OutageEntry {
  id: string;
  /** The minute the chain failed in (its first failure), and when it last failed in that minute. */
  minute: string;
  lastAt: string;
  kind: "chat" | "json" | "transcription" | "speech" | "pronunciation";
  purpose: string;
  links: OutageLink[];
  /** How often it failed so within that minute. */
  count: number;
}

/** The start of the period: the platform's day `days - 1` days before today, at its start. */
export const outageSince = (days: number, at?: Date): Date =>
  addDaysLocal(zoneOf("operation"), operationPeriod("day", at).start, -(days - 1));

export function aiOutageRoutes(app: FastifyInstance, db: Db) {
  const sql = db.core;

  app.get("/api/logs/ai-outages", { preHandler: guard("ai", "read") }, async (req) => {
    const q = OutageQuery.parse(req.query ?? {});
    const since = outageSince(q.days);
    const purpose = q.purpose ? sql`o.purpose = ${q.purpose}` : sql`true`;
    // As text first: a parameter cast straight to jsonb would be encoded as a JSON string by the driver.
    const vendor = q.vendor ? sql`o.links @> ${JSON.stringify([{ vendor: q.vendor }])}::text::jsonb` : sql`true`;
    const code = q.code ? sql`o.links @> ${JSON.stringify([{ code: q.code }])}::text::jsonb` : sql`true`;
    const inPeriod = sql`o.last_at >= ${since} and ${purpose} and ${vendor} and ${code}`;
    const before = q.before ? sql`o.id < ${q.before}` : sql`true`;
    const rows = await sql<
      {
        id: string;
        minute: Date;
        lastAt: Date;
        kind: OutageEntry["kind"];
        purpose: string;
        links: OutageLink[];
        count: number;
      }[]
    >`
      select o.id::text, o.minute, o.last_at, o.kind, o.purpose, o.links, o.count
      from platform.ai_outages o
      where ${inPeriod} and ${before}
      order by o.id desc limit ${q.limit + 1}`;
    // What the filters can choose from in the period, and how many failures it holds (with the filters).
    const [sums] = await sql<{ failures: number; purposes: string[]; vendors: string[]; codes: string[] }[]>`
      select coalesce((select sum(o.count) from platform.ai_outages o where ${inPeriod}), 0)::int as failures,
             coalesce((select array_agg(distinct o.purpose order by o.purpose) from platform.ai_outages o
               where o.last_at >= ${since}), '{}') as purposes,
             coalesce((select array_agg(distinct l->>'vendor' order by l->>'vendor') from platform.ai_outages o,
               jsonb_array_elements(o.links) l where o.last_at >= ${since}), '{}') as vendors,
             coalesce((select array_agg(distinct l->>'code' order by l->>'code') from platform.ai_outages o,
               jsonb_array_elements(o.links) l where o.last_at >= ${since}), '{}') as codes`;
    const more = rows.length > q.limit;
    const entries = rows.slice(0, q.limit).map((r): OutageEntry => ({
      id: r.id,
      minute: r.minute.toISOString(),
      lastAt: r.lastAt.toISOString(),
      kind: r.kind,
      purpose: r.purpose,
      links: r.links,
      count: r.count,
    }));
    return {
      days: q.days,
      since: since.toISOString(),
      failures: sums?.failures ?? 0,
      purposes: sums?.purposes ?? [],
      vendors: sums?.vendors ?? [],
      codes: sums?.codes ?? [],
      entries,
      next: more ? (entries.at(-1)?.id ?? null) : null,
    };
  });
}
