/**
 * Failures the console's code ignores on purpose, said in the log (ADR 0049). The same
 * handlers, names and codes as the portal's apps/api/src/logging/ignored.ts (its ADR 0667), written here as the
 * console's own (CONTRIBUTING: no code of the portal's beyond the listed copies), with one addition for the portal's
 * tables a console may run without (missingTableIgnored).
 *
 * A `.catch` that drops its error leaves no trace; these handlers keep the fallback the call site needs and write one
 * line first: a stable `code` (`ignored.<key>`), the reason and the error. Each code speaks at most once per ten
 * minutes, with the number left out since (`left`), so a failure in a loop is one line, not thousands. Warnings reach
 * the events store through the host's log shipper (ADR 0052); `reportFailure` / `failedWith` write at `error`
 * (code `failed.<key>`), which the API records as an event itself. A handler never throws.
 *
 *   .catch(warnIgnored("mail.sender-state", "the mail page shows the sender's last state a little late"))
 *   .catch(debugIgnored("http.body-cancel", "dropping an answer's body fails once its connection is gone"))
 *
 * scripts/swallow-check.mjs keeps new silent catches out of apps/api/src and apps/web/src.
 */

/** A level's method of a logger: pino's, Fastify's or a service's. */
type LevelFn = (obj: object, msg: string) => void;

/** The logger a line goes to; a service's may have only some levels: the API's logger writes the others. */
export interface IgnoredLog {
  error?: LevelFn;
  warn?: LevelFn;
  debug?: LevelFn;
}

/** How long a code stays quiet after it spoke. */
export const QUIET_MS = 10 * 60_000;

/** At most once per key and period: `take` says whether a key may speak now, and how many were left out since. */
export class Throttle {
  private readonly at = new Map<string, { last: number; left: number }>();
  constructor(private readonly ms = QUIET_MS) {}

  /** The number left out since the key last spoke when it may speak now (0 the first time); else null. */
  take(key: string, now = Date.now()): number | null {
    const seen = this.at.get(key);
    if (seen && now - seen.last < this.ms) {
      seen.left += 1;
      return null;
    }
    this.at.set(key, { last: now, left: 0 });
    return seen?.left ?? 0;
  }
}

/** Where a key must fit: the code of a log line is at most 64 characters (log-redaction.ts). */
const KEY = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*$/;

/** The API's logger, for handlers given none or one without their level. */
let fallbackLog: IgnoredLog | null = null;
/** One throttle for all handlers: their codes are fixed in the code, so the map stays small. */
const throttle = new Throttle();

/**
 * The logger of the handlers that weren't given one: the API's, set once at its start (main.ts). Without it (tests,
 * the command-line tools) the handlers only return their fallback.
 */
export function setIgnoredLog(log: IgnoredLog | null): void {
  fallbackLog = log;
}

/** The method of `level` of the given logger, else of the API's (setIgnoredLog); none in tests. */
function writer(level: "error" | "warn" | "debug", log: IgnoredLog | undefined): LevelFn | null {
  const own = log?.[level];
  if (own && log) return own.bind(log);
  const fallback = fallbackLog?.[level];
  return fallback && fallbackLog ? fallback.bind(fallbackLog) : null;
}

/** What a handler takes besides its key, reason and fallback: another logger, and fields for the line. */
export interface IgnoredOptions {
  log?: IgnoredLog | undefined;
  fields?: Record<string, unknown>;
}

/** Writes one throttled line for `code` at `level`; never throws. */
function say(level: "warn" | "debug", code: string, why: string, err: unknown, opts?: IgnoredOptions): void {
  try {
    const left = throttle.take(code);
    const write = writer(level, opts?.log);
    if (left !== null && write) write({ ...opts?.fields, err, code, ...(left ? { left } : {}) }, `ignored: ${why}`);
  } catch {
    // A logger that throws must not turn the ignored failure into a thrown one: the fallback still goes back.
  }
}

/** Checks a key once, where the handler is made: a wrong one is a programming error, not a runtime one. */
function checked(key: string): string {
  if (!KEY.test(key) || key.length > 56) throw new Error(`ignored: the key "${key}" is not a short dotted name`);
  return key;
}

/**
 * A `.catch` handler for a failure that may be ignored but should be seen when it piles up: a warning with the
 * code `ignored.<key>` and `why`, then `value` (undefined when left out) as the promise's result.
 */
export function warnIgnored<T = undefined>(key: string, why: string, value?: T, opts?: IgnoredOptions) {
  const code = `ignored.${checked(key)}`;
  return (err: unknown): T => {
    say("warn", code, why, err, opts);
    return value as T;
  };
}

/** As warnIgnored, at `debug`: for a failure that is the expected case (a cancel of what has ended, a cache miss). */
export function debugIgnored<T = undefined>(key: string, why: string, value?: T, opts?: IgnoredOptions) {
  const code = `ignored.${checked(key)}`;
  return (err: unknown): T => {
    say("debug", code, why, err, opts);
    return value as T;
  };
}

/**
 * For the body of an outside service's answer that can't be read or isn't JSON (an error page, a cut connection):
 * `value` instead, at `debug` with the code `ignored.<area>.body`. The answer's status says what went wrong.
 */
export function unreadBody<T>(area: string, value: T, opts?: IgnoredOptions) {
  return debugIgnored(
    `${area}.body`,
    "an answer's body couldn't be read: its status tells what went wrong",
    value,
    opts,
  );
}

/** SQLSTATEs of a table, column or schema that isn't there: a portal not installed or not migrated yet. */
const ABSENT = new Set(["42P01", "42703", "3F000"]);

/**
 * For a read of the portal's tables that a console may run without (no portal yet, an older one): the absence is
 * expected and said at `debug`; any other failure (a missing grant, a lost connection) is a warning. Both with the
 * code `ignored.<key>`, then `value`.
 */
export function missingTableIgnored<T>(key: string, why: string, value: T, opts?: IgnoredOptions) {
  const code = `ignored.${checked(key)}`;
  return (err: unknown): T => {
    const state = (err as { code?: unknown } | null)?.code;
    say(typeof state === "string" && ABSENT.has(state) ? "debug" : "warn", code, why, err, opts);
    return value;
  };
}

/**
 * Says a failure that is handled but must be seen, at `error`: the line becomes an event in the events store (ADR
 * 0049), with the code `failed.<key>`. Not throttled: the store counts each one. Never throws.
 */
export function reportFailure(key: string, why: string, err: unknown, opts?: IgnoredOptions): void {
  try {
    writer("error", opts?.log)?.({ ...opts?.fields, err, code: `failed.${key}` }, why);
  } catch {
    // As in say(): the failure was handled by the caller, the line is only lost.
  }
}

/** A `.catch` handler that reports the failure at `error` (reportFailure) and gives back `value` to go on with. */
export function failedWith<T = undefined>(key: string, why: string, value?: T, opts?: IgnoredOptions) {
  checked(key);
  return (err: unknown): T => {
    reportFailure(key, why, err, opts);
    return value as T;
  };
}

/** An answer's body that is dropped unread: cancelling it fails once its connection is gone, which is no matter. */
export const ignoreCancelFailure = debugIgnored(
  "http.body-cancel",
  "dropping an answer's body fails once its connection is gone",
);
