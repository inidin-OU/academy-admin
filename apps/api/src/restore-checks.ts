import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard, watch } from "./guard.js";
import { inventoryRoutes } from "./inventory.js";
import { securityRoutes } from "./security-watch.js";

/**
 * The portal's restore checks (its ADR 0380): deploy/restore-check.sh brings the newest backup back
 * next to the running Academy every month, compares and deletes it, and writes restore_checks. The
 * console lists them on the Server page and gives each a protocol to download as evidence (ISO
 * 27001 A.8.13). The rows hold counts and yes/no only, so the protocol holds nothing of the data.
 *
 * The check is the operator's choice (the portal's ADR 0390): off by default, an installation backs up
 * with its own system and the portal reports nothing. The switch here turns it on and picks the backup
 * system from a fixed list (platform_settings 'restoreCheck'). How the server reaches the backups
 * stays in its root-only settings file: nothing here becomes a command, a path or a password.
 */

/** The systems the portal's deploy/restore-check.sh knows; "commands" are the operator's own. */
export const SYSTEMS = ["borgmatic", "borg", "restic", "commands"] as const;
export const Switch = z.object({
  enabled: z.boolean().describe("Whether the server checks its newest backup every month and reports it here"),
  system: z
    .enum(SYSTEMS)
    .describe(
      "The backup system: borgmatic (Borg with borgmatic), borg (Borg 1), restic, or commands (the operator's own)",
    ),
});
export interface SwitchState {
  enabled: boolean;
  system: (typeof SYSTEMS)[number] | null;
  since: string | null;
}

export interface CheckItem {
  key: string;
  ok: boolean;
  detail: string;
}
export interface RestoreCheckRow {
  id: string;
  trigger: "timer" | "manual";
  status: "running" | "passed" | "failed";
  startedAt: Date;
  finishedAt: Date | null;
  backupTakenAt: Date | null;
  checks: CheckItem[];
  portalCommit: string | null;
  ticketNumber: string | null;
  evidence: string;
}

/** What each check compared, for the protocol (the script's keys). */
export const CHECK_NAMES: Record<string, string> = {
  dump: "Database dump brought back from the backup service",
  database: "Dump restored into a throwaway database",
  schema: "Migration level of the backup",
  tables: "Tables of the portal",
  rows: "Main tables have rows",
  schemas: "Schemas of the admin console and the website",
  files: "Sample files byte for byte the same",
  erasures: "Erasure log's file in the backup",
  age: "Age of the backup",
  cleanup: "Copy brought back deleted",
  finished: "Check finished",
};

const iso = (d: Date | null) => (d ? d.toISOString().replace(/\.\d{3}Z$/, "Z") : "–");

/** The protocol as Markdown: what was checked, when, with which result; nothing of the data. */
export function protocolOf(r: RestoreCheckRow): string {
  const minutes = r.finishedAt
    ? Math.max(0, Math.round((r.finishedAt.getTime() - r.startedAt.getTime()) / 60_000))
    : null;
  const age = r.backupTakenAt ? Math.round((r.startedAt.getTime() - r.backupTakenAt.getTime()) / 3_600_000) : null;
  const deleted = r.checks.find((c) => c.key === "cleanup");
  const lines = [
    `# Restore check ${r.evidence}`,
    "",
    "| | |",
    "|---|---|",
    `| Evidence ID | ${r.evidence} |`,
    `| Result | ${r.status === "passed" ? "Passed" : r.status === "failed" ? "Failed" : "Still running"} |`,
    `| Started | ${iso(r.startedAt)} (UTC) |`,
    `| Finished | ${iso(r.finishedAt)} (UTC)${minutes === null ? "" : `, ${minutes} min`} |`,
    `| Run by | ${r.trigger === "timer" ? "the monthly timer on the server" : "an administrator on the server (academy-restore-check)"} (deploy/restore-check.sh) |`,
    `| Source | the newest backup of the backup service${r.backupTakenAt ? `, taken ${iso(r.backupTakenAt)}` : ""} |`,
    `| Target | a throwaway database and a root-only folder on the production server, deleted after the check |`,
    `| Possible data loss | ${age === null ? "not stated by the backup service" : `up to ${age} hour${age === 1 ? "" : "s"} (the backup's age)`} |`,
    `| Portal version | ${r.portalCommit ?? "–"} |`,
    `| Test copy deleted | ${deleted ? (deleted.ok ? "yes" : "NO: see below") : "–"} |`,
    ...(r.ticketNumber ? [`| Ticket | ${r.ticketNumber} |`] : []),
    "",
    "## Checks",
    "",
    "| Check | Result | Detail |",
    "|---|---|---|",
    // What the check wrote is the server's: any kind of value, on one line of the table.
    ...r.checks.map((c) => `| ${cell(CHECK_NAMES[c.key] ?? c.key)} | ${c.ok ? "ok" : "FAILED"} | ${cell(c.detail)} |`),
    "",
    "The check holds counts and yes or no only: no content of the database or the files, and no file names.",
    "",
  ];
  return lines.join("\n");
}

/** REST-2026-007: at least three digits, all of them from the thousandth check of a year on. */
export const evidenceId = (year: number, seq: number) => `REST-${year}-${String(seq).padStart(3, "0")}`;

/** A value in one cell of a Markdown table: text, without the table's signs or line breaks. */
const cell = (v: unknown) =>
  String(v ?? "")
    .replace(/\|/g, "/")
    .replace(/\s+/g, " ")
    .trim();

export function restoreCheckRoutes(app: FastifyInstance, db: Db, config: Config) {
  // Beside them on the server page: what is installed where (the tab Installed, ADR 0012).
  inventoryRoutes(app, db);
  // And what the security watch found in it (ADR 0013).
  securityRoutes(app, db, config);
  const sql = db.core;
  const auth = new Auth(db.admin, config);

  /**
   * The rows with their evidence ID (REST-<year>-<number in that year>), newest first; none before the
   * portal's 0420. The number is the one the portal kept with the row (its migration
   * 0485); a portal before it still gets the count by start, as the console made it until then.
   */
  async function rows(id?: string): Promise<RestoreCheckRow[] | null> {
    const [has] = await sql<{ ok: boolean; kept: boolean }[]>`
      select to_regclass('restore_checks') is not null as ok,
        exists (select 1 from information_schema.columns where table_schema in ('public', 'platform') and table_name = 'restore_checks' and column_name = 'evidence_seq') as kept`;
    if (!has?.ok) return null;
    // zone: utc – the evidence numbers are a series per year, given by the triggers in UTC (portal migration 0485,
    // console migration 0021); moving them would take a migration of each for the hour or two around New Year.
    const year = sql`extract(year from r.started_at at time zone 'UTC')::int`;
    const number = has.kept
      ? sql`r.evidence_year as evidence_year, r.evidence_seq as evidence_seq`
      : sql`${year} as evidence_year, (row_number() over (partition by ${year} order by r.started_at, r.id))::int as evidence_seq`;
    const list = await sql<(Omit<RestoreCheckRow, "evidence"> & { evidenceYear: number; evidenceSeq: number })[]>`
      select * from (
        select r.id, r.trigger, r.status, r.started_at, r.finished_at, r.backup_taken_at, r.checks, r.portal_commit, t.number::text as ticket_number, ${number}
        from restore_checks r left join support_tickets t on t.id = r.ticket_id
      ) x
      where ${id ? sql`x.id = ${id}` : sql`true`}
      order by x.started_at desc limit 24`;
    return list.map(({ evidenceYear, evidenceSeq, ...r }) => ({
      ...r,
      evidence: evidenceId(evidenceYear, evidenceSeq),
    }));
  }

  /** The switch as the portal reads it (src/ops/restore-checks.ts): off without it, or with a system it doesn't know. */
  async function switchState(): Promise<SwitchState> {
    const [row] = await sql<{ value: { enabled?: unknown; system?: unknown; since?: unknown } }[]>`
      select value from platform_settings where key = 'restoreCheck'`;
    const v = row?.value ?? {};
    const system = SYSTEMS.find((x) => x === v.system) ?? null;
    return {
      enabled: v.enabled === true && system !== null,
      system,
      since: typeof v.since === "string" ? v.since : null,
    };
  }

  app.get("/api/restore-checks", { preHandler: watch }, async () => {
    const list = await rows();
    return {
      available: list !== null,
      setting: await switchState(),
      checks: (list ?? []).map((r) => ({
        id: r.id,
        evidence: r.evidence,
        trigger: r.trigger,
        status: r.status,
        startedAt: r.startedAt.toISOString(),
        finishedAt: r.finishedAt?.toISOString() ?? null,
        backupTakenAt: r.backupTakenAt?.toISOString() ?? null,
        checks: r.checks,
        ticketNumber: r.ticketNumber,
      })),
    };
  });

  app.put("/api/restore-checks/setting", { preHandler: guard("restoreChecks", "write") }, async (req) => {
    const next = Switch.parse(req.body);
    const before = await switchState();
    // The 35 days until a missing check opens a ticket count from switching on, not from earlier.
    const since = next.enabled ? (before.enabled && before.since ? before.since : new Date().toISOString()) : null;
    const value = { enabled: next.enabled, system: next.system, ...(since ? { since } : {}) };
    await sql`insert into platform_settings (key, value, updated_by) values ('restoreCheck', ${sql.json(value as never)}, null)
      on conflict (key) do update set value = excluded.value, updated_by = null, updated_at = now()`;
    await auth.audit(
      req.staff!.id,
      "restore_check_setting",
      { enabled: next.enabled, system: next.system, was: before.enabled ? before.system : "off" },
      req.ip,
    );
    return { setting: await switchState() };
  });

  app.get<{ Params: { id: string } }>("/api/restore-checks/:id/protocol", { preHandler: watch }, async (req, reply) => {
    const id = z.string().uuid().parse(req.params.id);
    const [r] = (await rows(id)) ?? [];
    if (!r) throw new AuthError(404, "not_found", "no such restore check");
    await auth.audit(req.staff!.id, "restore_check_protocol", { id, evidence: r.evidence }, req.ip);
    return reply
      .header("content-type", "text/markdown; charset=utf-8")
      .header("content-disposition", `attachment; filename="restore-check-${r.evidence}.md"`)
      .header("cache-control", "private, no-store")
      .send(protocolOf(r));
  });
}
