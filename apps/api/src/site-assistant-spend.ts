import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AuthError } from "./auth.js";
import type { Db, Sql } from "./db.js";
import { addDays } from "./time/calendar.js";
import { operationDay, operationPeriod } from "./time/operation.js";
import { guard } from "./guard.js";

/*
 * AI → Website assistant → Overview: what the marketing site's assistant spent, against its daily
 * budget. The site writes a row per day and model into site.assistant_costs (its migrations 0004
 * and 0006: answers, tokens, seconds heard, characters read aloud, euro cents) and keeps its budget
 * by the sum of today's rows, today being the UTC date (its lib/assistant/usage.ts). Conversations
 * per day come from its view site.assistant_days. Read as academy_site_assistant_reader only (the
 * site's migration 0011): nothing about a visitor, only sums.
 */

const READER = "academy_site_assistant_reader";
/** The ranges the page offers; the API takes any number of days in between. */
export const SPEND_DAYS = { min: 7, max: 365, default: 30 } as const;

/** The site not yet deployed with its migrations 0004/0006/0011: no tables, or no rights on them. */
const missing = (err: unknown) =>
  ["42P01", "42703", "3F000", "42501", "22023"].includes((err as { code?: string }).code ?? "");

/** The site's day: the platform's calendar day, as its budget counts it (the portal's ADR 0535, stage 1). */
export const siteDay = (at: Date) => operationDay(at);

/** The days from `days - 1` days before `today` up to `today`, oldest first. */
export function dayRange(today: string, days: number): string[] {
  return Array.from({ length: days }, (_, i) => addDays(today, i - (days - 1)));
}

const round = (cents: number) => Math.round(cents * 10_000) / 10_000;

export interface SpendDay {
  day: string;
  cents: number;
  answers: number;
  audioSeconds: number;
  characters: number;
  conversations: number;
}
export interface SpendModel {
  connection: string;
  model: string;
  cents: number;
  answers: number;
  inputTokens: number;
  outputTokens: number;
  audioSeconds: number;
  characters: number;
}
export type SpendView =
  | { available: false }
  | {
      available: true;
      /** The site's today (the platform's day) and when its budget starts anew. */
      today: string;
      resetsAt: string;
      /** Every day of the range, oldest first; days without use count 0. */
      days: SpendDay[];
      /** Per model over the whole range, the most expensive first. */
      models: SpendModel[];
      /** Per model today. */
      todayModels: SpendModel[];
    };

type ModelRow = Omit<SpendModel, "cents"> & { cents: number };

/** The site's tables under the site's reader role only. */
const asReader = <T>(sql: Sql, fn: (tx: Sql) => Promise<T>) =>
  sql.begin(async (tx) => {
    await tx.unsafe(`set local role ${READER}`);
    return fn(tx as unknown as Sql);
  }) as Promise<T>;

/**
 * How often each source helped an answer over the last `days` days, the site's days (the platform's, as the site
 * writes them); null before the site's tables.
 */
export async function sourceUses(sql: Sql, days: number, now = new Date()): Promise<Map<string, number> | null> {
  try {
    const rows = await asReader(
      sql,
      (tx) => tx<{ source: string; uses: number }[]>`
      select source, sum(uses)::int as uses from site.assistant_source_uses where day > ${siteDay(now)}::date - ${days}::int group by source`,
    );
    return new Map(rows.map((r) => [r.source, r.uses]));
  } catch (err) {
    if (missing(err)) return null;
    throw err;
  }
}

/** What the assistant spent per day and model over the last `days` days, up to `now`'s day on the platform. */
export async function readSpend(sql: Sql, days: number, now = new Date()): Promise<SpendView> {
  const today = siteDay(now);
  const range = dayRange(today, days);
  const from = range[0] ?? today;
  const as = <T>(fn: (tx: Sql) => Promise<T>) => asReader(sql, fn);
  try {
    const [perDay, conversations, perModel] = await as((tx) =>
      Promise.all([
        tx<{ day: string; cents: number; answers: number; audioSeconds: number; characters: number }[]>`
          select day::text as day, sum(cost_cents)::float8 as cents, sum(answers)::int as answers,
            sum(audio_seconds)::int as audio_seconds, sum(characters)::float8 as characters
          from site.assistant_costs where day between ${from}::date and ${today}::date group by day`,
        tx<{ day: string; conversations: number }[]>`
          select day::text as day, conversations from site.assistant_days where day between ${from}::date and ${today}::date`,
        tx<(ModelRow & { today: boolean })[]>`
          select connection, model, (day = ${today}::date) as today, sum(cost_cents)::float8 as cents,
            sum(answers)::int as answers, sum(input_tokens)::float8 as input_tokens, sum(output_tokens)::float8 as output_tokens,
            sum(audio_seconds)::int as audio_seconds, sum(characters)::float8 as characters
          from site.assistant_costs where day between ${from}::date and ${today}::date
          group by connection, model, 3`,
      ]),
    );
    const byDay = new Map(perDay.map((r) => [r.day, r]));
    const talks = new Map(conversations.map((r) => [r.day, r.conversations]));
    const models = new Map<string, SpendModel>();
    const todayModels: SpendModel[] = [];
    for (const r of perModel) {
      const key = `${r.connection}\u0000${r.model}`;
      const sum = models.get(key) ?? { ...zero(r.connection, r.model) };
      add(sum, r);
      models.set(key, sum);
      if (r.today) todayModels.push(add(zero(r.connection, r.model), r));
    }
    const sorted = (list: SpendModel[]) =>
      list
        .map((m) => ({ ...m, cents: round(m.cents) }))
        .sort((a, b) => b.cents - a.cents || a.model.localeCompare(b.model));
    return {
      available: true,
      today,
      resetsAt: operationPeriod("day", now).next.toISOString(),
      days: range.map((day) => {
        const r = byDay.get(day);
        return {
          day,
          cents: round(r?.cents ?? 0),
          answers: r?.answers ?? 0,
          audioSeconds: r?.audioSeconds ?? 0,
          characters: r?.characters ?? 0,
          conversations: talks.get(day) ?? 0,
        };
      }),
      models: sorted([...models.values()]),
      todayModels: sorted(todayModels),
    };
  } catch (err) {
    if (missing(err)) return { available: false };
    throw err;
  }
}

function zero(connection: string, model: string): SpendModel {
  return { connection, model, cents: 0, answers: 0, inputTokens: 0, outputTokens: 0, audioSeconds: 0, characters: 0 };
}
function add(to: SpendModel, r: ModelRow): SpendModel {
  to.cents += r.cents;
  to.answers += r.answers;
  to.inputTokens += r.inputTokens;
  to.outputTokens += r.outputTokens;
  to.audioSeconds += r.audioSeconds;
  to.characters += r.characters;
  return to;
}

const Query = z.object({
  days: z.coerce.number().int().min(SPEND_DAYS.min).max(SPEND_DAYS.max).default(SPEND_DAYS.default),
});

export function siteAssistantSpendRoutes(app: FastifyInstance, db: Db) {
  app.get("/api/site-assistant/spend", { preHandler: guard("siteAssistant", "read") }, async (req) => {
    const q = Query.safeParse(req.query);
    if (!q.success) throw new AuthError(400, "validation_failed", `days: ${SPEND_DAYS.min} to ${SPEND_DAYS.max}`);
    return readSpend(db.admin, q.data.days);
  });
}
