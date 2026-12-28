/**
 * The mail log's entries (ADR 0050, the portal's ADR 0668): one line per message the console tries to send, through
 * `platform.mail_log_console` (migration 0055). Never an address or content: the recipient's domain, the kind of mail,
 * the organisation's id, the way, the result, a short redacted error and a hash of the Message-ID. The portal and the
 * site have their own copies of these few rules (no code is shared between the repositories, CONTRIBUTING).
 */
import { createHash } from "node:crypto";
import { hostname } from "node:os";
import { domainToASCII } from "node:url";
import type { Sql } from "./db.js";

/** What came of one message: sent, deferred (a passing failure) or failed (refused). */
export type MailResult = "sent" | "deferred" | "failed";

/** One line of the mail log as the console's function takes it. */
export interface MailLogEntry {
  kind: string;
  domain: string | null;
  tenant: string | null;
  route: "smtp" | "m365" | "none";
  result: MailResult;
  code: string | null;
  error: string | null;
  messageHash: string | null;
  host: string;
}

/** The recipient's domain in lower case and as punycode, never the address; null when there is none. */
export function recipientDomain(to: string): string | null {
  const at = to.lastIndexOf("@");
  if (at < 0) return null;
  const domain = domainToASCII(
    to
      .slice(at + 1)
      .replace(/[>\s,;].*$/, "")
      .toLowerCase(),
  );
  return /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/.test(domain) ? domain : null;
}

/** Node's and nodemailer's codes for a connection that didn't come about or broke off: worth trying again. */
const PASSING = new Set([
  "ECONNECTION",
  "ECONNREFUSED",
  "ECONNRESET",
  "EDNS",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ESOCKET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);

/** A code the mail log takes, or null. */
const codeOf = (value: unknown): string | null =>
  typeof value === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(value) ? value : null;

/**
 * Whether a failure is passing (deferred) or a refusal (failed), with its code: an SMTP answer's number (4xx passing,
 * 5xx refused), Microsoft 365's status (429 and 5xx passing), a connection's code (passing) or the error's own code.
 */
export function failureOf(err: unknown): { result: "deferred" | "failed"; code: string | null } {
  const e = (typeof err === "object" && err ? err : {}) as { responseCode?: unknown; code?: unknown; name?: unknown };
  if (typeof e.responseCode === "number")
    return { result: e.responseCode < 500 ? "deferred" : "failed", code: `smtp:${e.responseCode}` };
  const graph = err instanceof Error ? /^Microsoft 365 (sign-in|sendMail) failed \((\d{3})/.exec(err.message) : null;
  if (graph) {
    const status = Number(graph[2]);
    const passing = status === 429 || status >= 500;
    return { result: passing ? "deferred" : "failed", code: `m365:${status}` };
  }
  if (e.name === "TimeoutError" || e.name === "AbortError") return { result: "deferred", code: "timeout" };
  const code = codeOf(e.code);
  return { result: code && PASSING.has(code) ? "deferred" : "failed", code };
}

/** SHA-256 of a Message-ID, or null without one. */
export const messageHash = (messageId: unknown): string | null =>
  typeof messageId === "string" && messageId ? createHash("sha256").update(messageId).digest("hex") : null;

/** The entry of one message, from what the sender knows of it. */
export function entryOf(
  mail: { to: string; kind?: string | undefined; tenantId?: string | null | undefined },
  route: MailLogEntry["route"],
  outcome: { result: MailResult; code?: string | null; error?: string | null; messageId?: unknown },
): MailLogEntry {
  return {
    kind: mail.kind && /^[a-z][a-z0-9_.-]{0,63}$/.test(mail.kind) ? mail.kind : "other",
    domain: recipientDomain(mail.to),
    tenant: mail.tenantId ?? null,
    route,
    result: outcome.result,
    code: outcome.code ?? null,
    error: outcome.error ? outcome.error.slice(0, 300) : null,
    messageHash: messageHash(outcome.messageId),
    host: hostname(),
  };
}

/** Who hears of an entry that couldn't be written: the API's logger once it is there (app.ts), else stderr. */
let trouble: (obj: object, msg: string) => void = (obj, msg) =>
  process.stderr.write(`${JSON.stringify({ level: "warn", component: "console-api", msg, ...obj })}\n`);
/** At most one such warning per ten minutes: an older database without the function would say it with every mail. */
const TROUBLE_MS = 10 * 60_000;
let troubleAt = 0;

/** Sets who hears of an entry that couldn't be written (the API's logger). */
export function onMailLogTrouble(warn: (obj: object, msg: string) => void): void {
  trouble = warn;
}

/** A warning about the mail log, not more often than every ten minutes. */
export function mailLogWarning(obj: object, msg: string): void {
  const now = Date.now();
  if (now - troubleAt < TROUBLE_MS) return;
  troubleAt = now;
  trouble(obj, msg);
}

/** Writes one entry; never throws (the send itself is never held up by its log), a failure is a warning. */
export async function logMail(sql: Sql, entry: MailLogEntry): Promise<void> {
  try {
    await sql`select platform.mail_log_console(${JSON.stringify(entry)}::text::jsonb)`;
  } catch (err) {
    mailLogWarning({ err, kind: entry.kind, result: entry.result }, "a mail log entry couldn't be written");
  }
}
