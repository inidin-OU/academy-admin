import type { Sql } from "./db.js";

/*
 * The two operator alarms that used to run in the portal (restore checks, malware scanner) are the console's
 * (its ADR 0008). Until the portal's part is removed, a switch in `platform_settings` says which of the two
 * runs an alarm, and exactly one does: the value `console` (the console's migration 0023 seeds it) lets the
 * console run it, anything else or no row leaves it to the portal, as before.
 */

export type AlarmKey = "restoreAlarm" | "scannerAlarm";

/** Whether the console runs this alarm. */
export async function consoleRunsAlarm(sql: Sql, key: AlarmKey): Promise<boolean> {
  const [row] = await sql<{ value: unknown }[]>`select value from platform.platform_settings where key = ${key}`;
  return row?.value === "console";
}

/** A ticket an alarm files, exactly as the portal filed it. */
export interface AlarmTicket {
  reporterName: string;
  subject: string;
  body: string;
  priority: "high" | "urgent";
  page: string;
}

/**
 * Files a platform ticket through the ticket system's own function (the same the portal called, ADR 0004):
 * the ticket, its first message, its event and the mail to the team, in the caller's transaction.
 */
export async function fileAlarmTicket(sql: Sql, t: AlarmTicket): Promise<string> {
  const payload = {
    tenantId: null,
    reporterAccountId: null,
    reporterUserId: null,
    reporterName: t.reporterName,
    queue: "platform",
    category: "server",
    priority: t.priority,
    subject: t.subject,
    body: t.body,
    context: { page: t.page },
  };
  const [row] = await sql<{ r: { id: string } }[]>`select platform.ticket_file(${sql.json(payload)}) as r`;
  if (!row) throw new Error("the ticket system gave no ticket");
  return row.r.id;
}
