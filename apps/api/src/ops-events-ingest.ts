/**
 * What reaches the events store from outside the APIs (ADR 0049): a server's shipper sends its journal's warnings and
 * errors as lines of the common format (the portal's ADR 0667, log-redaction.ts), the console's own pages their
 * browser errors. Each line is read field by field, redacted again and given its fingerprint here; a burst of one kind
 * becomes one report with its count. Nothing a line carries beyond the common fields is kept.
 */
import { eventOf, type EventLevel, type OpsEvent } from "./log-redaction.js";

/** One report of a kind to the store: its last occurrence, how often it came and the organisations it touched. */
export type ReportedEvent = OpsEvent & { count: number; tenants: string[] };

/** The most lines one shipment may hold. */
export const MAX_LINES = 500;
/** The most bytes one shipment may hold: the host port's own limit. */
export const MAX_BYTES = 256 * 1024;
/** How many kinds the store takes at once. */
const MAX_KINDS = 200;
const MAX_TENANTS = 20;

/** pino's numbers for the levels a shipper sends, and their names. */
const LEVELS: Record<string, EventLevel> = { "40": "warn", "50": "error", "60": "fatal" };
const NAMES = new Set<string>(["warn", "error", "fatal"]);

/** The level of a line as a name, or null below a warning. */
function levelOf(value: unknown): EventLevel | null {
  if (typeof value === "number") return LEVELS[String(value)] ?? null;
  return typeof value === "string" && NAMES.has(value) ? (value as EventLevel) : null;
}

/** A line's time when it is one, else now. */
function timeOf(value: unknown): Date | undefined {
  const at = typeof value === "number" ? new Date(value) : typeof value === "string" ? new Date(value) : null;
  return at && !Number.isNaN(at.getTime()) ? at : undefined;
}

/** The text of a field, or undefined. */
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/** One line of the common format as an event, or null when it isn't one (or below a warning). */
export function eventOfLine(line: Record<string, unknown>, host: string, component = "unknown"): OpsEvent | null {
  const level = levelOf(line.level);
  if (!level) return null;
  const err = (line.err ?? {}) as Record<string, unknown>;
  return eventOf({
    component: text(line.component) ?? component,
    level,
    msg: text(line.msg) ?? text(err.message) ?? "",
    code: line.code ?? err.code,
    stack: text(line.stack) ?? text(err.stack),
    host,
    requestId: line.requestId ?? line.reqId,
    job: line.job,
    tenant: line.tenant ?? line.tenantId,
    at: timeOf(line.time),
  });
}

/** Events counted by their kind: one report per kind, with its count and organisations; more kinds than the store takes are left. */
export function grouped(events: readonly OpsEvent[]): ReportedEvent[] {
  const kinds = new Map<string, ReportedEvent>();
  for (const e of events) {
    const k = kinds.get(e.fingerprint);
    if (!k && kinds.size >= MAX_KINDS) continue;
    const r: ReportedEvent = { ...e, count: (k?.count ?? 0) + 1, tenants: k?.tenants ?? [] };
    if (e.tenant && !r.tenants.includes(e.tenant) && r.tenants.length < MAX_TENANTS) r.tenants.push(e.tenant);
    kinds.set(e.fingerprint, r);
  }
  return [...kinds.values()];
}

/**
 * A shipper's batch: lines of JSON (one object each, the common format) from the server `host`. Lines that aren't
 * JSON objects or are below a warning count as skipped. Null when the batch is too large.
 */
export function shippedEvents(body: string, host: string): { events: ReportedEvent[]; skipped: number } | null {
  if (Buffer.byteLength(body) > MAX_BYTES) return null;
  const lines = body.split("\n").filter((l) => l.trim());
  if (lines.length > MAX_LINES) return null;
  const events: OpsEvent[] = [];
  for (const raw of lines) {
    try {
      const line = JSON.parse(raw) as unknown;
      const e =
        line && typeof line === "object" && !Array.isArray(line)
          ? eventOfLine(line as Record<string, unknown>, host)
          : null;
      if (e) events.push(e);
    } catch {
      // Not a line of the common format: skipped and counted below.
    }
  }
  return { events: grouped(events), skipped: lines.length - events.length };
}

/**
 * A browser error of the console's own pages: its message, stack and page (the route's pattern, no ids), and the
 * browser's family, major version and system (web/src/lib/client-errors.ts, the portal's ADR 0669).
 */
export interface ClientError {
  message: string;
  stack?: string | undefined;
  page: string;
  agent?: string | undefined;
}

/**
 * A browser error as an event of the component `console-web`, on the console's host. The browser goes in the stack's
 * first line, outside the fingerprint, so one kind stays one kind across browsers.
 */
export function clientEvent(err: ClientError, host: string, requestId?: string): OpsEvent {
  const head = err.agent ? `browser: ${err.agent}\n` : "";
  return eventOf({
    component: "console-web",
    level: "error",
    msg: `${err.page}: ${err.message}`,
    stack: err.stack ? `${head}${err.stack}` : head || undefined,
    host,
    requestId,
  });
}
