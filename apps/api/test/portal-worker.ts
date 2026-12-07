// Simulate the portal worker claiming console jobs and completing them with a controlled outcome.
import type { Sql } from "../src/db.js";

/** A job as the portal's worker claims it. */
export interface ClaimedJob {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  blob: Buffer | null;
  requestedBy: string;
}
/** What the fake portal does with a job: finish it done or failed, or leave it running (to finish later by hand). */
export type Outcome = { result: Record<string, unknown> } | { error: string; detail?: string } | "leave";

/**
 * A stand-in for the portal's worker (its ops/platform-jobs.ts): claims queued jobs of the kinds it
 * has a handler for, oldest first, writes the outcome back as the portal does (blob emptied) and
 * notifies `platform_jobs_done`. Every job it claimed is kept in `seen`, blob included.
 */
export class FakePortal {
  readonly handlers = new Map<string, (job: ClaimedJob) => Outcome | Promise<Outcome>>();
  readonly seen: ClaimedJob[] = [];
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(private readonly sql: Sql) {}

  on(kind: string, handler: (job: ClaimedJob) => Outcome | Promise<Outcome>) {
    this.handlers.set(kind, handler);
    return this;
  }

  start(ms = 25) {
    this.timer = setInterval(() => void this.tick(), ms);
    return this;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick() {
    if (this.busy || !this.handlers.size) return;
    this.busy = true;
    try {
      const jobs = await this.sql<ClaimedJob[]>`
        update platform_jobs j set status = 'running', started_at = now(), locked_until = now() + interval '10 minutes'
        where j.id in (select id from platform_jobs where status = 'queued' and kind in ${this.sql([...this.handlers.keys()])} order by created_at for update skip locked)
        returning j.id, j.kind, j.payload, j.blob, j.requested_by`;
      for (const job of jobs) {
        this.seen.push(job);
        const outcome = await this.handlers.get(job.kind)!(job);
        if (outcome !== "leave") await this.finish(job.id, outcome);
      }
    } finally {
      this.busy = false;
    }
  }

  /** Finishes a job as the portal does. */
  async finish(id: string, outcome: Exclude<Outcome, "leave">) {
    if ("result" in outcome) {
      await this
        .sql`update platform_jobs set status = 'done', result = ${this.sql.json(outcome.result as never)}, blob = null, locked_until = null, finished_at = now() where id = ${id}`;
    } else {
      await this
        .sql`update platform_jobs set status = 'failed', error = ${outcome.error}, error_detail = ${outcome.detail ?? outcome.error}, blob = null, locked_until = null, finished_at = now() where id = ${id}`;
    }
    await this.sql`select pg_notify('platform_jobs_done', ${id})`;
  }
}
