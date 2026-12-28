/**
 * The server status's alerts and their platform tickets: a limit passed, a server that doesn't answer, a failed
 * unit. Their own part because they write the portal's tickets, not the samples.
 */
import type { Db, Sql } from "../db.js";
import { LIMITS, type Metric } from "../server-status.js";
import { used, type ProbeData } from "./shared.js";

/** After this long without an answer a server opens a ticket. */
export const UNREACHABLE_ALERT_MS = 10 * 60_000;

interface Ticket {
  subject: string;
  body: string;
  priority: "high" | "urgent";
}

/**
 * A platform ticket from the server status: in the portal's support_tickets, queue platform, no
 * reporter (the core role's grants: insert only into the platform's queue). The team sees it in the
 * console's support area.
 */
export async function openTicket(core: Sql, t: Ticket, page: string): Promise<string> {
  return core.begin(async (tx) => {
    const [created] = await tx<{ id: string }[]>`
      insert into support_tickets (tenant_id, reporter_account_id, reporter_user_id, queue, subject, category, priority, context)
      values (null, null, null, 'platform', ${t.subject.slice(0, 200)}, 'server', ${t.priority}, ${tx.json({ page })})
      returning id`;
    await tx`insert into support_ticket_messages (ticket_id, author_account_id, author_user_id, side, body) values (${created!.id}, null, null, 'reporter', ${t.body})`;
    await tx`insert into support_ticket_events (ticket_id, actor_account_id, actor_user_id, kind, value) values (${created!.id}, null, null, 'opened', 'platform')`;
    return created!.id;
  });
}

/** Adds a message to a platform ticket of the server status: that it is back to normal, or news (ADR 0053). */
export async function noteBack(core: Sql, ticketId: string, text: string): Promise<void> {
  await core.begin(async (tx) => {
    await tx`insert into support_ticket_messages (ticket_id, author_account_id, author_user_id, side, body) values (${ticketId}, null, null, 'reporter', ${text})`;
    await tx`update support_tickets set updated_at = now() where id = ${ticketId} and queue = 'platform'`;
  });
}

/** What the alerts need: the console's database, the page its tickets link to, and the log. */
export interface AlertDeps {
  db: Db;
  page: string;
  log: { warn(obj: unknown, msg?: string): void };
}

/** An alert that is on or off: on for the first time, it opens a ticket; off again, it goes and the ticket hears it. */
export async function alert(
  deps: AlertDeps,
  a: {
    key: string;
    host: string;
    metric: Metric | "service";
    detail: string | null;
    value: number;
    limit: number;
    on: boolean;
    ticket: Ticket;
    back: string;
  },
): Promise<void> {
  const { db } = deps;
  if (a.on) {
    const [row] = await db.admin<{ fresh: boolean }[]>`
      insert into admin.server_alerts (key, host, metric, detail, value, limit_value) values (${a.key}, ${a.host}, ${a.metric}, ${a.detail}, ${a.value}, ${a.limit})
      on conflict (key) do update set value = excluded.value, detail = excluded.detail
      returning (xmax = 0) as fresh`;
    if (!row?.fresh) return;
    const id = await openTicket(db.core, a.ticket, deps.page);
    await db.admin`update admin.server_alerts set ticket_id = ${id} where key = ${a.key}`;
    return;
  }
  const [gone] = await db.admin<
    { ticketId: string | null }[]
  >`delete from admin.server_alerts where key = ${a.key} returning ticket_id`;
  if (gone?.ticketId) await noteBack(db.core, gone.ticketId, a.back);
}

const percent = (x: number) => `${Math.round(x * 100)} %`;
const NAMES: Record<Metric, string> = {
  load: "Load",
  memory: "Memory",
  disk: "Disk",
  connections: "Database connections",
};

/** The alerts of one probe: its limits (a value back under 90 % of its limit ends one), its answer, its failed units. */
export async function probeAlerts(deps: AlertDeps, data: ProbeData, now = Date.now()): Promise<void> {
  const name = `${data.host} (${data.address}, ${data.roles.join(", ") || "no role"})`;
  const silent =
    !data.reachable &&
    data.unreachableSince !== null &&
    now - Date.parse(data.unreachableSince) >= UNREACHABLE_ALERT_MS;
  await alert(deps, {
    key: `probe:${data.address}`,
    host: data.host,
    metric: "service",
    detail: `Host probe: ${data.error ?? "answers"}`,
    value: 0,
    limit: 1,
    on: silent,
    ticket: {
      subject: `Server ${name} doesn't answer`,
      priority: "urgent",
      body: `The host probe of ${name} hasn't answered since ${data.unreachableSince}: ${data.error}. Check the server, its firewall (port 9100 from the console's server) and its probe (systemctl status prometheus-node-exporter). This ticket hears when it is back.`,
    },
    back: `Back to normal: ${name} answers again.`,
  });
  if (!data.reachable) return;
  const checks: { metric: Metric; detail: string | null; value: number }[] = [];
  if (data.load && data.cpus)
    checks.push({ metric: "load", detail: null, value: data.load[1] / Math.max(1, data.cpus) });
  if (data.memory) checks.push({ metric: "memory", detail: null, value: used(data.memory) });
  for (const d of data.disks ?? []) checks.push({ metric: "disk", detail: d.path, value: used(d) });
  for (const c of checks) {
    const limit = LIMITS[c.metric];
    const key = [c.metric, data.address, c.detail].filter(Boolean).join(":");
    const what = `${NAMES[c.metric]}${c.detail ? ` ${c.detail}` : ""} on ${name}`;
    // Between 90 % of the limit and the limit an alert neither opens nor ends.
    if (c.value < limit && c.value >= limit * 0.9) {
      await db_touch(deps.db, key, c.value);
      continue;
    }
    await alert(deps, {
      key,
      host: data.host,
      metric: c.metric,
      detail: c.detail,
      value: c.value,
      limit,
      on: c.value >= limit,
      ticket: {
        subject: `${what}: ${percent(c.value)}`,
        priority: c.metric === "disk" ? "urgent" : "high",
        body: `${what} is at ${percent(c.value)}, past the limit of ${percent(limit)}. The console's server status shows its history; this ticket hears when it is back to normal.`,
      },
      back: `Back to normal: ${what} is at ${percent(c.value)}.`,
    });
  }
  const failed = new Set((data.services ?? []).filter((s) => s.state === "failed").map((s) => s.name));
  const prefix = `unit:${data.address}:`;
  const open = await deps.db.admin<
    { key: string }[]
  >`select key from admin.server_alerts where key like ${`${prefix}%`}`;
  for (const unit of new Set([...open.map((o) => o.key.slice(prefix.length)), ...failed])) {
    await alert(deps, {
      key: `${prefix}${unit}`,
      host: data.host,
      metric: "service",
      detail: `Unit ${unit} failed`,
      value: 0,
      limit: 1,
      on: failed.has(unit),
      ticket: {
        subject: `${unit} failed on ${name}`,
        priority: "urgent",
        body: `The unit ${unit} on ${name} is in the state failed. Look at it there: systemctl status ${unit}; journalctl -u ${unit} --since -1h. This ticket hears when it runs again.`,
      },
      back: `Back to normal: ${unit} on ${name} is no longer failed.`,
    });
  }
}

/** An open alert's value, kept current while it is between 90 % and its limit. */
async function db_touch(db: Db, key: string, value: number): Promise<void> {
  await db.admin`update admin.server_alerts set value = ${value} where key = ${key}`;
}
