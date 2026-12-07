import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { readAccess } from "./privacy.js";
import { COMPANY_TIME_ZONE } from "./time/zones.js";

/*
 * Retention periods for the platform's data (the portal's ADR 0324). The
 * portal keeps the plan (`platform_retention_plan`), its daily sweep and the runs with counts only
 * (`platform_retention_runs`); the console reads them and changes nothing. The plan's page shows per
 * kind its period, what happens and who does it, what goes next and when, and the last run: counts,
 * never a person. The support area's readers open it, as the other data protection pages.
 *
 * The accounting archive (`accounting_archive`): invoices, orders and payment records of erased
 * accounts and organisations, kept seven years after their financial year. Locked: only the platform's
 * accounting role reads it, and the rows name people (buyers), so reading them states a purpose like
 * any view of a person's data; the console's log keeps it. Its counts by source and year need none.
 */

const notYet = (err: unknown): never => {
  if ((err as { code?: string }).code === "42P01")
    throw new AuthError(
      409,
      "portal_outdated",
      "update the portal first: it keeps the retention plan and the accounting archive (its migration 0371)",
    );
  throw err;
};

/** Who reads the archive: accounting alone (the portal's ADR 0324: locked, readable only for accounting). */
export const ARCHIVE_READERS = ["accounting"] as const;

export const ARCHIVE_SOURCES = [
  "marketplace_invoices",
  "marketplace_commission_invoices",
  "marketplace_payouts",
  "marketplace_entries",
  "orders",
  "course_offer_payments",
  "course_orders",
  "course_feature_orders",
] as const;

export const ArchiveQuery = z.object({
  source: z.enum(ARCHIVE_SOURCES).optional().describe("Only records from this table"),
  year: z.coerce
    .number()
    .int()
    .min(2000)
    .max(2200)
    .optional()
    .describe("Only records of this financial year (calendar year, UTC time)"),
});

interface PlanRow {
  kind: string;
  position: number;
  periodHours: number | null;
  periodDays: number | null;
  periodMonths: number | null;
  countedFrom: string | null;
  noticeDays: number | null;
  action: string;
  doneBy: string;
  basis: string;
}
interface RunRow {
  startedAt: Date;
  finishedAt: Date | null;
  day: string | null;
  counts: Record<string, number>;
  forecast: Record<string, Forecast>;
  failed: string[];
}
interface Forecast {
  dueNow: number;
  within30Days: number;
  nextAt: string | null;
  notified?: number;
  toNotify30Days?: number;
}

async function plan(sql: Sql) {
  const rows = await sql<PlanRow[]>`
    select kind, position, period_hours, period_days, period_months, counted_from, notice_days, action, done_by, basis
    from platform_retention_plan order by position`.catch(notYet);
  const runs = await sql<RunRow[]>`
    select started_at, finished_at, to_char(day, 'YYYY-MM-DD') as day, counts, forecast, failed
    from platform_retention_runs order by started_at desc limit 30`.catch(notYet);
  const [archive] = await sql<
    { records: number; oldest: Date | null }[]
  >`select count(*)::int as records, min(occurred_at) as oldest from accounting_archive`.catch(notYet);
  const last = runs.find((r) => r.finishedAt) ?? null;
  return {
    plan: rows.map((p) => ({
      kind: p.kind,
      period: p.periodMonths
        ? { months: p.periodMonths }
        : p.periodDays
          ? { days: p.periodDays }
          : p.periodHours
            ? { hours: p.periodHours }
            : null,
      countedFrom: p.countedFrom,
      noticeDays: p.noticeDays,
      action: p.action,
      doneBy: p.doneBy,
      basis: p.basis,
      // What goes next, from the last run (counts only); none for what the sweep doesn't do.
      next: last?.forecast[p.kind] ?? null,
      lastCount: last && p.kind in last.counts ? last.counts[p.kind] : null,
    })),
    lastRun: last
      ? {
          startedAt: last.startedAt.toISOString(),
          finishedAt: last.finishedAt!.toISOString(),
          scheduled: last.day !== null,
          counts: last.counts,
          failed: last.failed,
        }
      : null,
    runs: runs.map((r) => ({
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString() ?? null,
      scheduled: r.day !== null,
      counts: r.counts,
      failed: r.failed,
    })),
    archive: { records: archive!.records, oldest: archive!.oldest?.toISOString() ?? null },
  };
}

interface ArchiveRow {
  id: string;
  source: string;
  sourceId: string;
  tenantId: string | null;
  accountId: string | null;
  organisation: Record<string, unknown> | null;
  record: Record<string, unknown>;
  occurredAt: Date;
  reason: string;
  archivedAt: Date;
}

export function retentionRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);

  /** The plan, what goes next and when, and the last runs: counts only. */
  app.get("/api/privacy/retention", { preHandler: guard("retention", "read") }, async () => plan(sql));

  /** The archive's records counted by source and financial year, and when each year's go: no names. */
  app.get(
    "/api/finance/archive/summary",
    { preHandler: guard("accountingArchive", "read", "only the platform's accounting reads the accounting archive") },
    async () => {
      const rows = await sql<{ source: string; year: number; records: number; goesAt: Date }[]>`
      select source, extract(year from occurred_at at time zone ${COMPANY_TIME_ZONE})::int as year, count(*)::int as records,
        -- zone: company – the archive's years are the company's, named with the zone
        ((date_trunc('year', min(occurred_at) at time zone ${COMPANY_TIME_ZONE}) + interval '1 year'
          + make_interval(months => coalesce((select period_months from platform_retention_plan where kind = 'accounting_records'), 84))) at time zone ${COMPANY_TIME_ZONE}) as goes_at
      from accounting_archive group by 1, 2 order by 2 desc, 1`.catch(notYet);
      return { years: rows.map((r) => ({ ...r, goesAt: r.goesAt.toISOString() })) };
    },
  );

  /** The archive's records themselves (at most 200, newest first): a purpose is stated and logged. */
  app.get(
    "/api/finance/archive",
    { preHandler: guard("accountingArchive", "read", "only the platform's accounting reads the accounting archive") },
    async (req) => {
      const access = await readAccess(sql, req);
      const q = ArchiveQuery.parse(req.query ?? {});
      const rows = await sql<ArchiveRow[]>`
      select id, source, source_id, tenant_id, account_id, organisation, record, occurred_at, reason, archived_at from accounting_archive
      where true ${q.source ? sql`and source = ${q.source}` : sql``}
        ${q.year ? sql`and extract(year from occurred_at at time zone ${COMPANY_TIME_ZONE}) = ${q.year}` : sql``}
      order by occurred_at desc, id limit 200`.catch(notYet);
      await auth.audit(
        req.staff!.id,
        "accounting_archive_read",
        { ...q, access, found: { records: rows.map((r) => r.id) } },
        req.ip,
      );
      return {
        records: rows.map((r) => ({
          id: r.id,
          source: r.source,
          sourceId: r.sourceId,
          tenantId: r.tenantId,
          accountId: r.accountId,
          organisation: r.organisation,
          record: r.record,
          occurredAt: r.occurredAt.toISOString(),
          reason: r.reason,
          archivedAt: r.archivedAt.toISOString(),
        })),
      };
    },
  );
}
