/**
 * The console's own errors as events (ADR 0049): every `error` and `fatal` line of its API and its background work
 * goes to the events store as well as to the journal, counted by kind and written every few seconds, never in the way
 * of a request. The portal has the same in its logging/events.ts; this is the console's own, smaller copy (no code of
 * the portal's, CONTRIBUTING). What can't be written stays in the journal, and a warning (never an error, which
 * would come back here) says so.
 */
import type { Sql } from "./db.js";
import { grouped } from "./ops-events-ingest.js";
import { reportEvents } from "./ops-events-store.js";
import type { OpsEvent } from "./log-redaction.js";

/** How often the batch goes, and how many occurrences wait at most; more are dropped and counted. */
const FLUSH_MS = 5000;
const MAX_WAITING = 2000;

/** The batches of the console's own events: `record` from the logger's hook, written by a timer. */
export class ConsoleEvents {
  private waiting: OpsEvent[] = [];
  private dropped = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private flushing: Promise<void> | null = null;
  private stopped = false;
  private warn: (obj: object, msg: string) => void = () => undefined;

  constructor(private readonly sql: Sql) {}

  /** Who hears of a batch that couldn't be written: the API's logger, once it is there. */
  onTrouble(warn: (obj: object, msg: string) => void): void {
    this.warn = warn;
  }

  /** Takes one event until the next batch. Never throws and never waits. */
  readonly record = (event: OpsEvent): void => {
    if (this.stopped) return;
    if (this.waiting.length >= MAX_WAITING) this.dropped++;
    else this.waiting.push(event);
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, FLUSH_MS);
    this.timer.unref?.();
  };

  /** Writes what is waiting now, one batch at a time. */
  flush(): Promise<void> {
    this.flushing ??= this.write().finally(() => (this.flushing = null));
    return this.flushing;
  }

  /** Writes what is left and takes no more (the API's close). */
  async stop(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.flush();
    this.stopped = true;
  }

  private async write(): Promise<void> {
    const batch = grouped(this.waiting);
    const dropped = this.dropped;
    this.waiting = [];
    this.dropped = 0;
    if (!batch.length) return;
    try {
      const kept = await reportEvents(this.sql, batch);
      if (kept < batch.length || dropped)
        this.warn({ events: batch.length, kept, dropped }, "some error events were not kept: see the journal");
    } catch (err) {
      this.warn({ err, events: batch.length }, "the error events couldn't be written: they are in the journal only");
    }
  }
}
