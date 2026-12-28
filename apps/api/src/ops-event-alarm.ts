/**
 * The alarm on the platform's errors (ADR 0053): every five minutes the
 * console looks at Logs → Errors and events. A kind of error never seen before (level error or fatal) and a kind whose
 * count in a window jumps far above its own baseline each raise one alert: kept with the kind (its page shows it), in
 * the console's log (`ops_event_alert`), and on a platform ticket the way the server status's alerts file theirs
 * (server-probes/alerts.ts, as the log shipper's silence does): one ticket while it is open, further alerts as messages
 * on it, a new ticket once it is resolved or closed. No new channel. Kinds, counts and times only.
 */
import type { Db, Sql } from "./db.js";
import { noteBack, openTicket } from "./server-probes/alerts.js";
import {
  alarmState,
  alertsOf,
  countWindows,
  isSpike,
  raiseNewKinds,
  raiseSpike,
  sweepAlerts,
  type AlertView,
  type RaisedAlert,
} from "./ops-event-alarm-store.js";

/** How often the alarm looks. */
export const OPS_EVENT_ALARM_EVERY_MS = 5 * 60_000;
/** At most this many alerts are listed on one ticket message; the rest are counted. */
const LISTED = 20;

/** What a look did: alerts raised, and the ticket they went to (null: none raised, or it couldn't be filed). */
export interface AlarmLook {
  raised: number;
  ticketId: string | null;
}

/** One look: new kinds and spikes raised, logged, and told on the alarm's ticket. */
export async function opsEventAlarmRound(db: Db, page: string): Promise<AlarmLook> {
  const sql = db.admin;
  const state = await alarmState(sql);
  if (!state) return { raised: 0, ticketId: null };
  const raised: RaisedAlert[] = [];
  if (state.newKinds) raised.push(...(await raiseNewKinds(sql, state.watchedFrom)));
  // The windows are counted also while spikes are off, so the baselines are ready when they are switched on.
  const counted = await countWindows(sql, state);
  if (state.spikes)
    for (const c of counted.filter((x) => isSpike(x, state))) {
      const spike = await raiseSpike(sql, c);
      if (spike) raised.push(spike);
    }
  for (const a of raised) await auditAlert(sql, a);
  await sweepAlerts(sql);
  const untold = await alertsOf(sql, { untold: true }, 500);
  if (!untold.length) return { raised: raised.length, ticketId: null };
  const ticketId = await tell(db, page, state.ticketId, untold);
  return { raised: raised.length, ticketId };
}

/** Each alert is in the console's log, without a team member: which kind, why, its window and counts. */
async function auditAlert(sql: Sql, a: RaisedAlert): Promise<void> {
  const detail = {
    alert: a.id,
    fingerprint: a.fingerprint,
    reason: a.reason,
    component: a.component,
    level: a.level,
    count: Number(a.count),
    ...(a.baseline === null ? {} : { baseline: Math.round(a.baseline * 100) / 100 }),
    from: a.windowFrom.toISOString(),
    to: a.windowTo.toISOString(),
  };
  await sql`insert into admin.audit (staff_id, action, detail) values (null, 'ops_event_alert', ${sql.json(detail)})`;
}

/** Whether the alarm's ticket is still worked on (the platform's queue, through the core role as it was filed). */
async function stillOpen(core: Sql, ticketId: string): Promise<boolean> {
  const [t] = await core<{ status: string }[]>`select status from support_tickets where id = ${ticketId}`;
  return !!t && t.status !== "resolved" && t.status !== "closed";
}

/** One line of an alert, with the link to its kind. */
export function alertLine(a: AlertView, page: string): string {
  const what = `${a.component} ${a.level}${a.code ? ` ${a.code}` : ""}: ${(a.msg ?? "").slice(0, 160)}`;
  const why =
    a.reason === "new"
      ? `new kind, ${a.count} time${a.count === 1 ? "" : "s"} so far`
      : `spike, ${a.count} times in ${Math.max(1, Math.round((Date.parse(a.windowTo) - Date.parse(a.windowFrom)) / 60_000))} minutes against a baseline of ${Math.round((a.baseline ?? 0) * 10) / 10}`;
  return `- ${what} (${why}) ${new URL(`/logs/events/${a.fingerprint}`, page).toString()}`;
}

/** The alerts as a ticket's text: listed up to a limit, the rest counted. */
export function alertText(alerts: readonly AlertView[], page: string): string {
  const lines = alerts.slice(0, LISTED).map((a) => alertLine(a, page));
  if (alerts.length > LISTED) lines.push(`- and ${alerts.length - LISTED} more under Logs → Errors and events`);
  return lines.join("\n");
}

/** Tells the alerts on the alarm's open ticket, or on a new one; marks them with it; gives back the ticket. */
async function tell(db: Db, page: string, ticketId: string | null, alerts: AlertView[]): Promise<string> {
  const fresh = alerts.filter((a) => a.reason === "new").length;
  const spikes = alerts.length - fresh;
  const text = alertText(alerts, page);
  let id: string;
  if (ticketId && (await stillOpen(db.core, ticketId))) {
    id = ticketId;
    await noteBack(db.core, id, `More errors to look at:\n${text}`);
  } else {
    const parts = [
      fresh ? `${fresh} new kind${fresh === 1 ? "" : "s"}` : "",
      spikes ? `${spikes} spike${spikes === 1 ? "" : "s"}` : "",
    ];
    id = await openTicket(
      db.core,
      {
        subject: `Errors: ${parts.filter(Boolean).join(", ")}`,
        priority: alerts.some((a) => a.level === "fatal") ? "urgent" : "high",
        body:
          `The console's alarm on the platform's errors raised:\n${text}\n` +
          "Each link opens the kind under Logs → Errors and events, with its stack, its last occurrences and their " +
          "request ids. Mark a kind known or resolved there. This ticket hears of further alerts while it is open; " +
          "resolve or close it when they are dealt with: the next alert after that opens a new one.",
      },
      new URL("/logs/events", page).toString(),
    );
    await db.admin`update admin.ops_event_alarm set ticket_id = ${id}`;
  }
  await db.admin`update admin.ops_event_alerts set ticket_id = ${id} where id = any(${alerts.map((a) => a.id)}::bigint[])`;
  return id;
}
