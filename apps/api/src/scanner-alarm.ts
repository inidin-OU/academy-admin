/*
 * The malware scanner's alarm (the portal's ADR 0407, moved here by
 * ADR 0008 of the console). Only the portal's API can see whether its scanner answers, and every upload is refused
 * while it doesn't: the API writes its state into platform.service_state (host, service, ok/off/down) and the console
 * decides. Not set up in production, or not answering, puts an alert on the server status and opens one urgent ticket
 * for the platform's team; back again, the alert goes and the ticket hears it. The alert's key, the ticket's wording
 * and its marks are the portal's own (until its switch `scannerAlarm` says `console`, the portal did the same), so an
 * alert and a ticket the portal opened are neither opened again nor left open.
 */

import { consoleRunsAlarm, fileAlarmTicket } from "./alarm-switch.js";
import type { Db, Sql } from "./db.js";
import { warnIgnored } from "./ignored.js";

export const SCANNER_ALARM_EVERY_MS = 5 * 60_000;
export type ScannerState = "ok" | "off" | "down";

/** Applies what one host reports: on for the first time, it files a ticket; off again, it goes and the ticket hears it. */
export async function applyScannerState(sql: Sql, page: string, host: string, state: ScannerState): Promise<void> {
  const key = `service:malware_scanner:${host}`;
  if (state === "off" || state === "down") {
    const detail = `Malware scanner (ClamAV): ${state === "off" ? "not set up" : "not answering"}`;
    // The alert and its ticket stand together: no alert without a ticket, however the round ends.
    await sql.begin(async (tx) => {
      const [alert] = await tx<{ fresh: boolean }[]>`
        insert into platform.server_alerts (key, host, metric, detail, value, limit_value) values (${key}, ${host}, 'service', ${detail}, 0, 1)
        on conflict (key) do update set detail = excluded.detail
        returning (xmax = 0) as fresh`;
      if (!alert?.fresh) return;
      const id = await fileAlarmTicket(tx as unknown as Sql, {
        reporterName: "Server status",
        priority: "urgent",
        subject: `${detail} on ${host}: uploads are refused`,
        body:
          state === "off"
            ? `The API on ${host} runs in production without a malware scanner (no CLAMD_SOCKET in its settings). Every upload is refused until one is set up: deploy/install-clamav.sh installs ClamAV and sets CLAMD_SOCKET (docs/configuration.md). This ticket hears when it is back.`
            : `The malware scanner the API on ${host} uses (CLAMD_SOCKET) doesn't answer. Every upload is refused until it does: check the clamd service on the host. This ticket hears when it is back.`,
        page,
      });
      await tx`update platform.server_alerts set ticket_id = ${id} where key = ${key}`;
    });
    return;
  }
  const [cleared] = await sql<
    { ticketId: string | null }[]
  >`delete from platform.server_alerts where key = ${key} returning ticket_id`;
  if (!cleared?.ticketId) return;
  const note = { body: `Back to normal: the malware scanner on ${host} answers again.` };
  await sql`select platform.ticket_note(${cleared.ticketId}::uuid, ${sql.json(note)})`.catch(
    warnIgnored("alarms.scanner-note", "the ticket's note that the scanner is back couldn't be written"),
  );
}

/** One round, where the console runs the alarm and the tables are there: every host's last report. */
export async function scannerAlarmRound(db: Db, page: string): Promise<number | null> {
  const [there] = await db.admin<{ ok: boolean }[]>`
    select to_regclass('platform.service_state') is not null and to_regclass('platform.server_alerts') is not null
      and to_regclass('platform.support_tickets') is not null as ok`;
  if (!there?.ok || !(await consoleRunsAlarm(db.admin, "scannerAlarm"))) return null;
  const rows = await db.admin<{ host: string; state: ScannerState }[]>`
    select host, state from platform.service_state where service = 'malware_scanner' order by host`;
  for (const r of rows) await applyScannerState(db.admin, page, r.host, r.state);
  return rows.length;
}
