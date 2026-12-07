/*
 * The marketplace's payout runs (marketplace.ts registers them in its order): the runs' view, preparing,
 * releasing here or through the portal, reminding the sellers withheld, cancelling, marking payouts, and the
 * runs' files and a payout's statement. Accounting prepares and releases, auditors read.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { type Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Sql } from "./db.js";
import type { guard } from "./guard.js";
import { runCsv, runSepa, statementOf } from "./marketplace-documents.js";
import {
  cancelRun,
  marketplaceSettings,
  markPayout,
  MarkPayoutRequest,
  prepareRun,
  PreparePayoutRunRequest,
  runs,
  type MarketplaceProvider,
  type PayoutRunView,
  type RunProvider,
} from "./marketplace-money.js";
import { auditReleased, RELEASED_BY_PORTAL, RELEASED_HERE, RELEASES, releaseHere } from "./marketplace-release.js";
import { orgAudit } from "./org-audit.js";
import { answer, askOnce, openJob, wait, WAIT_MS, type JobView, type Pending } from "./platform-jobs.js";

/** A route's id parameter. */
export const Id = z.object({ id: z.uuid() });

/** Sends a file to download, never cached. */
export const download = (reply: FastifyReply, type: string, name: string, body: string | Uint8Array) =>
  reply
    .header("content-type", type)
    .header("content-disposition", `attachment; filename="${name}"`)
    .header("cache-control", "no-store")
    .send(typeof body === "string" ? body : Buffer.from(body));

/** The payout runs' view and their release, here or through the portal; built once per registration. */
export function runHelpers(sql: Sql, auth: Auth, config: Config) {
  /**
   * The newest release and reminder jobs of the runs: a release the portal is still at, how the last went,
   * and whether sellers were reminded.
   */
  const runJobs = async (ids: string[]) =>
    ids.length
      ? sql<{ id: string; kind: string; runId: string; status: string; error: string | null }[]>`
    select distinct on (kind, payload->>'runId') id, kind, payload->>'runId' as run_id, status, error from platform_jobs
    where kind in ('payout_run_release', 'remind_sellers') and payload->>'runId' = any(${ids}::text[]) order by kind, payload->>'runId', created_at desc`
      : [];

  /**
   * The runs as the portal shows them; a run prepared or released here names the console's team member
   * (the portal shows none), with releasedAutomatically from the log.
   */
  const runsView = async (): Promise<
    (PayoutRunView & {
      releasedHere: boolean;
      releasedByPortal: boolean;
      releaseJob: { id: string; status: string; error: string | null } | null;
      reminded: boolean;
    })[]
  > => {
    const list = await runs(sql);
    const ids = list.map((r) => r.id);
    const jobs = await runJobs(ids);
    const prepared = await auth.actors(["payout_run_prepared"], "runId", ids);
    const released = await auth.actors(RELEASES, "runId", ids);
    const automatic = await auth.flagged(RELEASES, "runId", ids, "automatic");
    return list.map((r) => ({
      ...r,
      preparedBy: r.preparedBy ?? prepared.get(r.id)?.name ?? null,
      releasedBy: r.releasedBy ?? released.get(r.id)?.name ?? null,
      releasedAutomatically: automatic.has(r.id),
      releasedHere: RELEASED_HERE.includes(r.provider),
      releasedByPortal: RELEASED_BY_PORTAL.includes(r.provider),
      releaseJob: ((j) => (j ? { id: j.id, status: j.status, error: j.error } : null))(
        jobs.find((j) => j.runId === r.id && j.kind === "payout_run_release"),
      ),
      reminded: jobs.some((j) => j.runId === r.id && j.kind === "remind_sellers" && j.status !== "failed"),
    }));
  };

  /**
   * Asks the portal to release a Mollie, Mangopay, Adyen or Viva run, once: never while a release
   * job of the run is queued or running. Each payout's outcome is in the job's result.
   */
  const askRelease = async (req: FastifyRequest, runId: string, automatic: boolean): Promise<JobView | Pending> => {
    const id = await askOnce(sql, "payout_run_release", {
      field: "runId",
      value: runId,
      staff: req.staff!,
      busy: new AuthError(409, "payout_release_pending", "the portal is releasing this run already"),
    });
    await auth.audit(
      req.staff!.id,
      "payout_run_release_asked",
      { runId, job: id, ...(automatic ? { automatic: true } : {}) },
      req.ip,
    );
    return wait(sql, id, WAIT_MS);
  };

  /** Releases a run the console can pay itself; every payout of it goes into its organisation's audit trail. */
  const release = async (req: FastifyRequest, runId: string, automatic: boolean) => {
    const { provider, payouts } = await releaseHere(sql, config, runId);
    await auth.audit(
      req.staff!.id,
      "payout_run_released",
      { runId, provider, ...(automatic ? { automatic: true } : {}) },
      req.ip,
    );
    await auditReleased(sql, req.staff!, payouts);
  };
  return { runsView, askRelease, release };
}

/** What the payout runs' routes use of the marketplace's shared context. */
export interface RunsContext {
  sql: Sql;
  auth: Auth;
  read: { preHandler: ReturnType<typeof guard> };
  write: { preHandler: ReturnType<typeof guard> };
  site: string;
  config: Config;
  runsView: ReturnType<typeof runHelpers>["runsView"];
  askRelease: ReturnType<typeof runHelpers>["askRelease"];
  release: ReturnType<typeof runHelpers>["release"];
}

/** Registers the payout runs: preparing, releasing, reminding, cancelling and marking payouts. */
export function registerRuns(app: FastifyInstance, ctx: RunsContext) {
  const { sql, auth, read, write, runsView, askRelease, release } = ctx;

  // ── Payout runs: accounting prepares and releases, auditors read ─────────

  app.get("/api/marketplace/runs", read, async () => ({ runs: await runsView() }));

  app.post("/api/marketplace/runs", write, async (req) => {
    const { provider } = PreparePayoutRunRequest.parse(req.body ?? {});
    const automatic = (await marketplaceSettings(sql)).payouts.release === "automatic";
    const { runId, withheld } = await prepareRun(sql, provider as RunProvider);
    await auth.audit(req.staff!.id, "payout_run_prepared", { runId, provider, withheld: withheld.length }, req.ip);
    // With automatic release the run goes out at once: here, or through the portal for its providers.
    if (!automatic) return { runs: await runsView() };
    if (RELEASED_HERE.includes(provider)) {
      await release(req, runId, true);
      return { runs: await runsView() };
    }
    // The run is prepared whatever becomes of the release; the page shows the job.
    const job = await askRelease(req, runId, true);
    return { runs: await runsView(), job };
  });

  app.post("/api/marketplace/runs/:id/release", write, async (req, reply) => {
    const { id } = Id.parse(req.params);
    const [run] = await sql<
      { provider: MarketplaceProvider; status: string }[]
    >`select provider, status from marketplace_payout_runs where id = ${id}`;
    if (!run) throw new AuthError(404, "not_found", "no such payout run");
    if (!RELEASED_BY_PORTAL.includes(run.provider)) {
      await release(req, id, false);
      return { runs: await runsView() };
    }
    if (run.status !== "prepared")
      throw new AuthError(409, "payout_run_not_prepared", "only a prepared run can be released");
    const out = answer(await askRelease(req, id, false));
    return reply.code(out.status).send({ ...out.body, runs: await runsView() });
  });

  /** Mails the administrators of the organisations the run withheld for missing seller data, once per run. */
  app.post("/api/marketplace/runs/:id/remind", write, async (req, reply) => {
    const { id } = Id.parse(req.params);
    const [run] = await sql`select 1 from marketplace_payout_runs where id = ${id}`;
    if (!run) throw new AuthError(404, "not_found", "no such payout run");
    const [withheld] = await sql<
      { n: number }[]
    >`select count(*)::int as n from marketplace_payouts where run_id = ${id} and status = 'withheld'`;
    if (!withheld!.n) throw new AuthError(409, "nobody_withheld", "the run withheld no organisation");
    const job = await askOnce(sql, "remind_sellers", {
      field: "runId",
      value: id,
      staff: req.staff!,
      busy: new AuthError(409, "sellers_reminded", "the sellers of this run were reminded already"),
      statuses: ["queued", "running", "done"],
    });
    await auth.audit(req.staff!.id, "payout_sellers_reminded", { runId: id, job, organisations: withheld!.n }, req.ip);
    const out = answer(await wait(sql, job, WAIT_MS));
    return reply.code(out.status).send({ ...out.body, runs: await runsView() });
  });

  app.post("/api/marketplace/runs/:id/cancel", write, async (req) => {
    const { id } = Id.parse(req.params);
    // A run the portal is releasing stays: cancelling it now would race the release.
    if (await openJob(sql, "payout_run_release", "runId", id))
      throw new AuthError(409, "payout_release_pending", "the portal is releasing this run");
    await cancelRun(sql, id);
    await auth.audit(req.staff!.id, "payout_run_cancelled", { runId: id }, req.ip);
    return { runs: await runsView() };
  });

  /** A released payout reached the organisation, or its transfer failed (booked back for the next run). */
  app.post("/api/marketplace/payouts/:id/mark", write, async (req) => {
    const { id } = Id.parse(req.params);
    const body = MarkPayoutRequest.parse(req.body);
    const p = await markPayout(sql, id, body.paid, body.reason);
    const action = body.paid ? "payout_paid" : "payout_failed";
    await auth.audit(req.staff!.id, action, { tenantId: p.tenantId, payout: id }, req.ip);
    await orgAudit(sql, { tenantId: p.tenantId, staff: req.staff! }, action, `payout:${id}`, {
      amountCents: p.amountCents,
      currency: p.currency,
      ...(body.paid ? {} : { reason: body.reason ?? null }),
    });
    return { runs: await runsView() };
  });
}

/** Registers a run's SEPA and CSV files and a payout's statement. */
export function registerRunFiles(app: FastifyInstance, ctx: RunsContext) {
  const { sql, auth, read, write, site, config } = ctx;

  /** The SEPA credit transfer file of a released run, for the host's bank: IBANs, so accounting only. */
  app.get("/api/marketplace/runs/:id/sepa.xml", write, async (req, reply) => {
    const { id } = Id.parse(req.params);
    const file = await runSepa(sql, config.consoleKey, id);
    await auth.audit(req.staff!.id, "payout_run_exported", { runId: id, format: "sepa" }, req.ip);
    return download(reply, "application/xml; charset=utf-8", `payout-run-${file.number}.xml`, file.xml);
  });

  app.get("/api/marketplace/runs/:id/payouts.csv", read, async (req, reply) => {
    const { id } = Id.parse(req.params);
    const file = await runCsv(sql, id);
    return download(reply, "text/csv; charset=utf-8", `payout-run-${file.number}.csv`, file.csv);
  });

  app.get("/api/marketplace/payouts/:id/statement.pdf", read, async (req, reply) => {
    const { id } = Id.parse(req.params);
    const pdf = await statementOf(sql, site, id);
    return download(reply, "application/pdf", `${pdf.number}.pdf`, pdf.bytes);
  });
}
