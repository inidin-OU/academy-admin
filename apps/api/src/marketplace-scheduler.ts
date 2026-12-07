/**
 * The scheduled payout runs (ADR 0205; the portal's ADR 0469). Once a week or a
 * month (as the marketplace settings say) a run is prepared per provider, the organisations left out
 * for missing seller data are reminded (a platform job: the portal has the mailer), and where runs
 * are released automatically the run goes out: here for the manual way and Stripe, through the
 * portal's payout_run_release job for the others (the portal holds those providers' keys).
 *
 * Exactly one side schedules at a time: `platform_settings.payoutScheduler` is `portal` (the portal's
 * 6-hourly sweep, the default) or `console`. This timer does nothing unless
 * the switch says `console`, and the portal's sweep does nothing unless it says `portal`.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError, type Staff } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { marketplaceSettings, prepareRun, RUN_PROVIDERS, type RunProvider } from "./marketplace-money.js";
import { auditReleased, RELEASED_HERE, releaseHere } from "./marketplace-release.js";
import { askOnce } from "./platform-jobs.js";
import { periodStartSql } from "./time/sql.js";
import { zoneOf } from "./time/zones.js";

/** The platform setting that says which side schedules the runs. */
export const SCHEDULER_KEY = "payoutScheduler";
/** The sides that can schedule the runs. */
export const SCHEDULERS = ["portal", "console"] as const;
/** The side that schedules the runs. */
export type PayoutScheduler = (typeof SCHEDULERS)[number];

/** Who the scheduler is where a person is asked for: a job's requester and an organisation's audit entry. */
const SCHEDULER: Staff = { id: "payout-scheduler", email: "payout-scheduler", name: "Payout scheduler", roles: [] };

/** Which side schedules the runs; `portal` while the setting isn't there (the default until the rollout). */
export async function payoutScheduler(sql: Sql): Promise<PayoutScheduler> {
  const [row] = await sql<{ value: unknown }[]>`select value from platform_settings where key = ${SCHEDULER_KEY}`;
  return row?.value === "console" ? "console" : "portal";
}

/** Stores which side schedules the runs. */
export async function savePayoutScheduler(sql: Sql, value: PayoutScheduler): Promise<void> {
  await sql`insert into platform_settings (key, value, updated_by) values (${SCHEDULER_KEY}, ${sql.json(value)}, null)
    on conflict (key) do update set value = excluded.value, updated_by = null, updated_at = now()`;
}

/**
 * Whether a provider's scheduled run is due (the portal's runDue): the marketplace is on and pays
 * through the provider, none of its runs is waiting, and none was prepared in this week or month yet.
 */
export async function runDue(sql: Sql, provider: RunProvider = "manual"): Promise<boolean> {
  const m = await marketplaceSettings(sql);
  if (!m.enabled || !m.payouts.providers.includes(provider)) return false;
  // The company pays out: its week (from Monday 00:00) and its month count in its zone (portal ADR 0535, stage 3).
  const period = periodStartSql(sql, m.payouts.interval === "weekly" ? "week" : "month", zoneOf("company"));
  const [r] = await sql<{ due: boolean }[]>`
    select not exists (select 1 from marketplace_payout_runs where provider = ${provider}
      and (status = 'prepared' or (status <> 'cancelled' and prepared_at >= ${period}))) as due`;
  return r?.due ?? false;
}

interface Log {
  error(obj: unknown, msg?: string): void;
}

/** What one sweep did, per provider: the run it prepared, if any. */
export interface SweepResult {
  provider: RunProvider;
  runId: string;
  withheld: number;
  released: "here" | "asked" | null;
}

/**
 * One look at every provider: prepares the runs that are due, reminds, and releases automatically.
 * A provider that fails is logged and the others go on. Does nothing while the switch isn't `console`.
 */
export async function sweepPayoutRuns(
  deps: { sql: Sql; auth: Auth; config: Config },
  log: Log,
): Promise<SweepResult[]> {
  const { sql, auth, config } = deps;
  const done: SweepResult[] = [];
  for (const provider of RUN_PROVIDERS) {
    // Asked again for each provider: a flip of the switch stops the sweep where it is.
    if ((await payoutScheduler(sql)) !== "console") break;
    try {
      if (!(await runDue(sql, provider))) continue;
      const { runId, withheld } = await prepareRun(sql, provider);
      await auth.audit(
        null,
        "payout_run_prepared",
        { runId, provider, withheld: withheld.length, scheduled: true },
        null,
      );
      if (withheld.length)
        await askOnce(sql, "remind_sellers", {
          field: "runId",
          value: runId,
          staff: SCHEDULER,
          busy: new AuthError(409, "sellers_reminded", "the sellers of this run were reminded already"),
          statuses: ["queued", "running", "done"],
        }).catch((err: unknown) => {
          if (!(err instanceof AuthError)) throw err;
        });
      let released: SweepResult["released"] = null;
      if ((await marketplaceSettings(sql)).payouts.release === "automatic") {
        if (RELEASED_HERE.includes(provider)) {
          const out = await releaseHere(sql, config, runId);
          await auth.audit(null, "payout_run_released", { runId, provider, automatic: true, scheduled: true }, null);
          await auditReleased(sql, SCHEDULER, out.payouts);
          released = "here";
        } else {
          const job = await askOnce(sql, "payout_run_release", {
            field: "runId",
            value: runId,
            staff: SCHEDULER,
            busy: new AuthError(409, "payout_release_pending", "the portal is releasing this run already"),
          });
          await auth.audit(null, "payout_run_release_asked", { runId, job, automatic: true, scheduled: true }, null);
          released = "asked";
        }
      }
      done.push({ provider, runId, withheld: withheld.length, released });
    } catch (err) {
      // The run stays as far as it got: prepared, to be released by accounting; the next look prepares nothing twice.
      if (err instanceof AuthError && err.code === "marketplace_not_set_up") break;
      log.error({ err, provider }, "scheduled payout run failed");
    }
  }
  return done;
}

/** The timer: a look every six hours (as the portal's had), the first two minutes after the start. */
export function startPayoutScheduler(
  deps: { sql: Sql; auth: Auth; config: Config },
  log: Log,
  everyMs = 6 * 3_600_000,
  firstMs = 120_000,
): () => Promise<void> {
  let running: Promise<unknown> | undefined;
  const tick = () => {
    running ??= sweepPayoutRuns(deps, log)
      .catch((err: unknown) => log.error({ err }, "payout run sweep failed"))
      .finally(() => (running = undefined));
  };
  const first = setTimeout(tick, firstMs);
  const timer = setInterval(tick, everyMs);
  first.unref();
  timer.unref();
  return async () => {
    clearTimeout(first);
    clearInterval(timer);
    await running;
  };
}

/**
 * GET shows which side schedules the runs; PUT (the platform's administrators only: it decides who
 * moves money) flips it. Every flip is in the console's log.
 */
export function schedulerRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  app.get("/api/marketplace/scheduler", { preHandler: guard("marketplace", "read") }, async () => ({
    scheduler: await payoutScheduler(sql),
  }));
  app.put(
    "/api/marketplace/scheduler",
    {
      preHandler: guard(
        "marketplace.settings",
        "write",
        "only the platform's administrators change who schedules the payout runs",
      ),
    },
    async (req) => {
      const { scheduler } = z.object({ scheduler: z.enum(SCHEDULERS) }).parse(req.body);
      const before = await payoutScheduler(sql);
      await savePayoutScheduler(sql, scheduler);
      await auth.audit(req.staff?.id ?? null, "payout_scheduler_set", { from: before, to: scheduler }, req.ip);
      return { scheduler };
    },
  );
}
