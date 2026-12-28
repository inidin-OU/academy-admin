/**
 * The log shipper's alert (ADR 0052): a server whose probe answers but whose shipper hasn't delivered for 15 minutes
 * opens a platform ticket, as a silent probe does. The shipper sends at least an empty batch every five minutes, so
 * silence means it stopped, can't reach the console's host port, or its server's clock or certificate went wrong. A
 * server whose shipper never delivered has none yet (its host probe's install.sh wasn't run again): nothing to miss.
 */
import { alert, type AlertDeps } from "./alerts.js";
import type { ProbeData } from "./shared.js";

/** After this long without a delivery, while the probe answers, a server's shipper opens a ticket. */
export const SHIPPER_SILENT_MS = 15 * 60_000;

/** The shipper's alert of one server whose probe answered: on while it is silent, off once it delivers again. */
export async function shipperAlert(deps: AlertDeps, data: ProbeData, now = Date.now()): Promise<void> {
  if (!data.reachable) return;
  const [row] = await deps.db.admin<
    { shippedAt: Date }[]
  >`select shipped_at from admin.host_log_shippers where address = ${data.address}`;
  if (!row) return;
  const name = `${data.host} (${data.address})`;
  await alert(deps, {
    key: `shipper:${data.address}`,
    host: data.host,
    metric: "service",
    detail: "Log shipper",
    value: 0,
    limit: 1,
    on: now - row.shippedAt.getTime() >= SHIPPER_SILENT_MS,
    ticket: {
      subject: `The log shipper of ${name} is silent`,
      priority: "high",
      body: `The log shipper of ${name} hasn't delivered since ${row.shippedAt.toISOString()}, though its host probe answers: its warnings and errors don't reach the console. Look at it there: systemctl status academy-log-ship.timer academy-log-ship.service; journalctl -u academy-log-ship --since -1h. This ticket hears when it delivers again.`,
    },
    back: `Back to normal: the log shipper of ${name} delivers again.`,
  });
}
