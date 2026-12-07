/**
 * What the website assistant spent (apps/api/src/site-assistant-spend.ts): per day and model, read
 * from the site's own cost rows. The site's day is the platform's day (the platform zone, Europe/Paris by
 * default); its budget starts anew at midnight there.
 */

import { day } from "./dates";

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
      today: string;
      resetsAt: string;
      days: SpendDay[];
      models: SpendModel[];
      todayModels: SpendModel[];
    };

/** The ranges the overview offers, in days. */
export const SPEND_RANGES = [7, 30, 90] as const;
export type SpendRange = (typeof SPEND_RANGES)[number];

/** Cents as euro text; an amount above 0 but under a cent says so instead of 0.00 €. */
export function euroText(cents: number): string {
  if (cents > 0 && cents < 1) return "< 0.01 €";
  return `${(cents / 100).toFixed(2)} €`;
}

/** Where today stands against the budget: none set (0), fine, near it (80 % on) or used up. */
export type BudgetState = "none" | "ok" | "near" | "used";
export function budgetState(spentCents: number, budgetCents: number): BudgetState {
  if (budgetCents <= 0) return "none";
  if (spentCents >= budgetCents) return "used";
  return spentCents >= 0.8 * budgetCents ? "near" : "ok";
}

/** Today's share of the budget in whole percent (may be above 100: the last answer may cross it). */
export const budgetPercent = (spentCents: number, budgetCents: number) =>
  budgetCents > 0 ? Math.round((100 * spentCents) / budgetCents) : 0;

/** How long until the budget starts anew: "3 h 12 min", "12 min". */
export function untilReset(resetsAt: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.ceil((Date.parse(resetsAt) - now) / 60_000));
  const h = Math.floor(minutes / 60);
  return h ? `${h} h ${minutes % 60} min` : `${minutes} min`;
}

export interface SpendSummary {
  totalCents: number;
  /** Per day of the range, the days without use included. */
  averageCents: number;
  /** The most expensive day, or null when nothing was spent. */
  peak: SpendDay | null;
  /** Days with any cost. */
  activeDays: number;
  /** Days that reached today's budget. */
  daysAtBudget: number;
  conversations: number;
  answers: number;
}

/** The range in a few numbers, measured against today's budget. */
export function spendSummary(days: SpendDay[], budgetCents: number): SpendSummary {
  let peak: SpendDay | null = null;
  let totalCents = 0;
  let activeDays = 0;
  let daysAtBudget = 0;
  let conversations = 0;
  let answers = 0;
  for (const d of days) {
    totalCents += d.cents;
    conversations += d.conversations;
    answers += d.answers;
    if (d.cents > 0) activeDays += 1;
    if (budgetCents > 0 && d.cents >= budgetCents) daysAtBudget += 1;
    if (d.cents > 0 && (!peak || d.cents > peak.cents)) peak = d;
  }
  return {
    totalCents,
    averageCents: days.length ? totalCents / days.length : 0,
    peak,
    activeDays,
    daysAtBudget,
    conversations,
    answers,
  };
}

/** A round top for the chart's scale, at least the value and close above it: 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten. */
export function niceCeiling(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (step * power >= value) return step * power;
  return 10 * power;
}

/** A day of the site's calendar as "26 Nov", shown as it is (a civil date, the same in every zone). */
export const shortDay = (value: string) => day(value, { day: "numeric", month: "short" });
