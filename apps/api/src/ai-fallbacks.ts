import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { connections, type Tx } from "./ai-setup.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { addDays, startOfLocalDay } from "./time/calendar.js";
import { now } from "./time/clock.js";
import { operationDay } from "./time/operation.js";
import { zoneOf } from "./time/zones.js";

/**
 * The platform's AI fallbacks (the portal's ADR 0546): which of its models were given up before the
 * one that answered, and why, per provider, model and reason, over the last days in the platform's
 * time. The portal keeps them with the answer's usage row (`ai_usage.fell_back`, codes only). Only the
 * platform's own providers count: an organisation's own chain is its own, not even in sums. Read only.
 */
export const FallbackQuery = z.object({ days: z.coerce.number().int().min(1).max(90).default(30) });

export interface FallbackRow {
  /** The provider (one key) and model given up. */
  connectionId: string;
  vendor: string;
  model: string;
  /** Why: stream_stalled:<phase>, call_timeout:<phase>, http_<status>, rate_limited, no_credit, paused, invalid_output, network, error. */
  code: string;
  count: number;
  lastAt: string;
}

export interface FallbacksView {
  days: number;
  /** The first moment counted: the start of the platform's day `days - 1` days ago. */
  since: string;
  /** That day in the platform's calendar, "YYYY-MM-DD": what the page names. */
  sinceDay: string;
  /** Calls the platform's providers answered in the period, and how many of them only after a fallback. */
  calls: number;
  fellBack: number;
  rows: FallbackRow[];
}

/** The period's start: today and the `days - 1` platform days before it, from midnight in the platform's zone. */
export const fallbackSinceDay = (days: number, at: Date = now()): string => addDays(operationDay(at), -(days - 1));
export const fallbackSince = (days: number, at: Date = now()): Date =>
  startOfLocalDay(zoneOf("operation"), fallbackSinceDay(days, at));

export async function platformFallbacks(sql: Tx, days: number, at: Date = now()): Promise<FallbacksView> {
  const since = fallbackSince(days, at);
  const sinceDay = fallbackSinceDay(days, at);
  const ids = (await connections(sql)).map((c) => c.id);
  if (!ids.length) return { days, since: since.toISOString(), sinceDay, calls: 0, fellBack: 0, rows: [] };
  const [totals] = await sql<{ calls: number; fellBack: number }[]>`
    select count(*)::int as calls, count(*) filter (where fell_back is not null)::int as fell_back
    from ai_usage
    where connection_id = any(${ids}::uuid[]) and created_at >= ${since} and created_at < ${at}`;
  const rows = await sql<(Omit<FallbackRow, "lastAt"> & { lastAt: Date })[]>`
    select f->>'connectionId' as connection_id, f->>'vendor' as vendor, f->>'model' as model, f->>'code' as code,
           count(*)::int as count, max(u.created_at) as last_at
    from ai_usage u cross join lateral jsonb_array_elements(u.fell_back) f
    where u.fell_back is not null and u.connection_id = any(${ids}::uuid[])
      and u.created_at >= ${since} and u.created_at < ${at}
      and f->>'connectionId' = any(${ids}::text[])
    group by 1, 2, 3, 4
    order by count(*) desc, max(u.created_at) desc`;
  return {
    days,
    since: since.toISOString(),
    sinceDay,
    calls: totals?.calls ?? 0,
    fellBack: totals?.fellBack ?? 0,
    rows: rows.map((r) => ({ ...r, lastAt: r.lastAt.toISOString() })),
  };
}

/** GET /api/ai/fallbacks: read by those who read the AI costs (function ai, read). */
export function aiFallbackRoutes(app: FastifyInstance, db: Db) {
  const sql = db.core;
  const read = { preHandler: guard("ai", "read") };
  app.get("/api/ai/fallbacks", read, async (req): Promise<FallbacksView> => {
    const { days } = FallbackQuery.parse(req.query ?? {});
    return platformFallbacks(sql, days);
  });

  /**
   * What each provider served, per model and task, over the last days (ADR 0237): today and the days before it,
   * from midnight in the platform's zone (stage 1, ADR 0021 addendum Z7), as the fallbacks count them.
   */
  app.get("/api/ai/usage", read, async (req) => {
    const { days } = FallbackQuery.parse(req.query ?? {});
    const since = fallbackSince(days);
    const ids = (await connections(sql)).map((c) => c.id);
    const rows = ids.length
      ? await sql<
          {
            connectionId: string;
            model: string;
            purpose: string | null;
            calls: number;
            inputTokens: number;
            outputTokens: number;
            seconds: number;
            characters: number;
            costEur: number;
            lastAt: Date;
          }[]
        >`
          select connection_id, model, purpose, count(*)::int as calls,
                 coalesce(sum(input_tokens), 0)::float8 as input_tokens, coalesce(sum(output_tokens), 0)::float8 as output_tokens,
                 coalesce(sum(audio_seconds), 0)::float8 as seconds, coalesce(sum(characters), 0)::float8 as characters,
                 coalesce(sum(cost_eur), 0)::float8 as cost_eur, max(created_at) as last_at
          from ai_usage
          where connection_id = any(${ids}::uuid[]) and created_at >= ${since}
          group by connection_id, model, purpose
          order by max(created_at) desc`
      : [];
    return {
      days,
      since: since.toISOString(),
      sinceDay: fallbackSinceDay(days),
      timeZone: zoneOf("operation"),
      rows: rows.map((r) => ({ ...r, lastAt: r.lastAt.toISOString() })),
    };
  });
}
