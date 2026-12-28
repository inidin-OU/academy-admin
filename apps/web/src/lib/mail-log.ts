/** Logs → Mail log (the API's mail-log-routes.ts, ADR 0050): the answers' types, the filters' query and the choices. */

/** The applications that send mail. */
export const MAIL_APPS = ["portal", "console", "site"] as const;

/** What came of a message. */
export const MAIL_RESULTS = ["sent", "deferred", "failed"] as const;

/** The periods the page offers, in days (the log keeps 30). */
export const MAIL_DAYS = [1, 7, 30] as const;

/** One message as the log keeps it: the recipient's domain, never the address. */
export interface MailLine {
  id: string;
  at: string;
  app: string;
  kind: string;
  domain: string | null;
  tenant: { id: string; name?: string | null } | null;
  route: string;
  result: string;
  code: string | null;
  error: string | null;
  messageHash: string | null;
}

/** One page of the log, with the kinds of the period to choose from. */
export interface MailPage {
  days: number;
  lines: MailLine[];
  kinds: string[];
  next: string | null;
}

/** The counts of one of the platform's days. */
export interface MailDay {
  day: string;
  sent: number;
  deferred: number;
  failed: number;
}

/** The counts per day of the period. */
export interface MailDays {
  days: number;
  counts: MailDay[];
}

/** The filters: all but the period optional. */
export interface MailFilter {
  days: number;
  app?: string | undefined;
  kind?: string | undefined;
  result?: string | undefined;
  domain?: string | undefined;
  tenant?: string | undefined;
  before?: string | undefined;
}

/** The query of /api/logs/mail and /api/logs/mail/days: only what is set, trimmed. */
export function mailQuery(f: MailFilter): string {
  const p = new URLSearchParams({ days: String(f.days) });
  for (const k of ["app", "kind", "result", "domain", "tenant", "before"] as const) {
    const v = f[k]?.trim();
    if (v) p.set(k, v);
  }
  return `?${p.toString()}`;
}

/** Whether a text is a domain the filter takes (never an address), for the field's hint. */
export const isDomain = (text: string) => /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/.test(text.trim().toLowerCase());

/** The tone of a result's badge. */
export function resultTone(result: string): string {
  if (result === "failed") return "bg-red-100 text-red-900";
  if (result === "deferred") return "bg-amber-100 text-amber-900";
  return "bg-emerald-100 text-emerald-900";
}
