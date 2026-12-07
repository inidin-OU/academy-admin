import { t, type MessageKey } from "@/lib/i18n";

/** A model given up in a chain that failed altogether, as the API's ai-outages.ts gives it. */
export interface OutageLink {
  modelId: string;
  connectionId: string;
  vendor: string;
  model: string;
  code: string;
}

/** One minute, task and chain that failed altogether (the portal's ADR 0547), with how often. */
export interface OutageEntry {
  id: string;
  minute: string;
  lastAt: string;
  kind: "chat" | "json" | "transcription" | "speech" | "pronunciation";
  purpose: string;
  links: OutageLink[];
  count: number;
}

export interface OutagePage {
  days: number;
  since: string;
  failures: number;
  purposes: string[];
  vendors: string[];
  codes: string[];
  entries: OutageEntry[];
  next: string | null;
}

export interface OutageFilter {
  days: number;
  purpose?: string;
  vendor?: string;
  code?: string;
  before?: string;
}

/** The periods the page offers, in days (today and the days before, in the platform's time). */
export const OUTAGE_DAYS = [1, 7, 30, 90] as const;

/** The query of /api/logs/ai-outages: only what is set. */
export function outageQuery(f: OutageFilter): string {
  const p = new URLSearchParams({ days: String(f.days) });
  if (f.purpose) p.set("purpose", f.purpose);
  if (f.vendor) p.set("vendor", f.vendor);
  if (f.code) p.set("code", f.code);
  if (f.before) p.set("before", f.before);
  return `?${p.toString()}`;
}

/**
 * Why a model was given up, in the words of AI → Use's fallbacks (the codes of the portal's ADR 0546): `http_<status>`
 * with its status, the others by name; a code the console doesn't know yet as it is.
 */
export function reasonText(code: string): string {
  const http = /^http_(\d{3})$/.exec(code);
  if (http) return t("ai.fallbacks.reasons.http", { status: http[1] ?? "" });
  const key = `ai.fallbacks.reasons.${code.replace(":", "_")}`;
  const text = t(key as MessageKey);
  return text === key ? code : text;
}

/** A task's name as the AI page gives it, else the portal's name for it. */
export function purposeText(purpose: string): string {
  const key = `ai.purposes.${purpose}`;
  const text = t(key as MessageKey);
  return text === key ? purpose : text;
}
