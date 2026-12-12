/**
 * Orders to a server's update helper (ADR 0029; steps U2 and U3 of the plan "Server-Updates aus der Konsole"): a person
 * asks a server to simulate or install exactly chosen Debian updates, to restart chosen services or itself. The order
 * waits in admin.host_update_orders until the server's helper fetches it (host-update-listener.ts), runs it once and
 * answers. The helper (the portal's deploy/host-probe/host-update.sh) checks every order itself; the checks here only
 * keep the console from sending what the helper would refuse anyway. Nothing here creates an order but createOrder,
 * and only a person's request calls that.
 */
import type { Db } from "./db.js";

/** What an order asks of a server. */
export type HostUpdateAction = "simulate" | "upgrade" | "restart" | "reboot";

/** An order as the console keeps it. */
export interface HostUpdateOrder {
  id: string;
  address: string;
  action: HostUpdateAction;
  packages: string[];
  expect: string[];
  units: string[];
  state: "waiting" | "fetched" | "done" | "refused" | "failed" | "expired";
  staffId: string | null;
  reason: string | null;
  changes: HostUpdateChange[];
  unitStates: { unit: string; state: string }[];
  output: string | null;
  createdAt: string;
  expiresAt: string;
  fetchedAt: string | null;
  finishedAt: string | null;
}

/** One line of apt's plan: the package, its version now (empty: new), the version it gets and from where. */
export interface HostUpdateChange {
  name: string;
  installed: string;
  new: string;
  origin: string;
}

/** Why an order can't be made: the request is not well-formed, or the server has one open already. */
export class OrderError extends Error {
  constructor(
    readonly kind: "invalid" | "busy",
    message: string,
  ) {
    super(message);
  }
}

/** A package with its exact version, "name=version", as the helper (host-update.sh) takes it. */
export const PACKAGE = /^[a-z0-9][a-z0-9+.-]{0,99}(:[a-z0-9]{1,16})?=[A-Za-z0-9.+~:-]{1,120}$/;
/** A service the helper may restart: the probe's own list (its install.sh, UNITS). */
export const UNIT =
  /^(academy-[a-z0-9.@_-]+|Academy[a-z0-9.@_-]*|postgresql@[0-9a-z_-]+|redis-server|nginx|livekit|coturn|docker|containerd|clamav-daemon|prometheus-node-exporter|ssh)[.]service$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ADDRESS = /^[0-9]{1,3}(\.[0-9]{1,3}){3}$/;

/** A fetched order the server never answered (the helper gives up after an hour) counts as failed after this. */
const ANSWER_MINUTES = 70;

/** A request for an order, before it is kept. */
export interface OrderRequest {
  address: string;
  action: HostUpdateAction;
  packages?: string[];
  expect?: string[];
  units?: string[];
  staffId: string | null;
}

/** Checks a request as the helper will: the right fields for the action, each well-formed, within the limits. */
export function checkRequest(r: OrderRequest): Required<Omit<OrderRequest, "staffId">> {
  const packages = [...new Set(r.packages ?? [])];
  const expect = [...new Set(r.expect ?? [])];
  const units = [...new Set(r.units ?? [])];
  const bad = (why: string) => new OrderError("invalid", why);
  if (!ADDRESS.test(r.address)) throw bad("not a server's address");
  if (packages.some((p) => !PACKAGE.test(p)) || expect.some((p) => !PACKAGE.test(p)))
    throw bad("a package is not name=version");
  if (units.some((u) => !UNIT.test(u))) throw bad("a service the helper may not restart");
  if (packages.length > 200 || expect.length > 400 || units.length > 20) throw bad("too many at once");
  const want: Record<HostUpdateAction, [boolean, boolean, boolean]> = {
    simulate: [true, false, false],
    upgrade: [true, true, false],
    restart: [false, false, true],
    reboot: [false, false, false],
  };
  const fields = want[r.action];
  if (!fields) throw bad("an unknown action");
  const have = [packages.length > 0, expect.length > 0, units.length > 0];
  if (have.some((h, i) => h !== fields[i])) throw bad(`the fields of ${r.action} are not as they must be`);
  return { address: r.address, action: r.action, packages, expect, units };
}

/** Keeps a person's order for the server's helper; refused while the server has one open. */
export async function createOrder(db: Db, r: OrderRequest): Promise<HostUpdateOrder> {
  const o = checkRequest(r);
  await expireOrders(db);
  try {
    const [row] = await db.admin<Row[]>`
      insert into admin.host_update_orders (address, action, packages, expect, units, staff_id)
      values (${o.address}, ${o.action}, ${o.packages}::text[], ${o.expect}::text[], ${o.units}::text[], ${r.staffId})
      returning *`;
    return orderOf(row!);
  } catch (err) {
    if ((err as { code?: string }).code === "23505")
      throw new OrderError("busy", "the server has an order open: wait for its answer");
    throw err;
  }
}

/** Orders nobody fetched in time expire; fetched ones the server never answered fail. */
export async function expireOrders(db: Db): Promise<void> {
  await db.admin`update admin.host_update_orders set state = 'expired', finished_at = now()
    where state = 'waiting' and expires_at < now()`;
  await db.admin`update admin.host_update_orders set state = 'failed', reason = 'the server sent no answer', finished_at = now()
    where state = 'fetched' and fetched_at < now() - make_interval(mins => ${ANSWER_MINUTES})`;
}

/** A server's next order, now fetched, or null; notes that its helper asked. */
export async function nextOrder(db: Db, address: string): Promise<HostUpdateOrder | null> {
  await db.admin`insert into admin.host_update_helpers (address) values (${address})
    on conflict (address) do update set seen_at = now()`;
  await expireOrders(db);
  const [row] = await db.admin<Row[]>`
    update admin.host_update_orders set state = 'fetched', fetched_at = now()
    where id = (select id from admin.host_update_orders where address = ${address} and state = 'waiting'
                order by created_at limit 1 for update skip locked)
    returning *`;
  return row ? orderOf(row) : null;
}

/** The order as the helper reads it (host-update.sh's parse): one field per line. */
export function orderText(o: HostUpdateOrder): string {
  const lines = [
    "academy-host-update 1",
    `id ${o.id}`,
    `action ${o.action}`,
    `expires ${Math.floor(Date.parse(o.expiresAt) / 1000)}`,
    ...o.packages.map((p) => `pkg ${p}`),
    ...o.expect.map((p) => `expect ${p}`),
    ...o.units.map((u) => `unit ${u}`),
  ];
  return lines.join("\n") + "\n";
}

/** A helper's answer (host-update.sh's result), read strictly; null when it is not one. */
export interface HostUpdateResult {
  id: string;
  status: "done" | "refused" | "failed";
  reason: string;
  changes: HostUpdateChange[];
  unitStates: { unit: string; state: string }[];
  output: string;
}

/** One line of an answer's head into r (status into its own slot); false when the line is not one it knows. */
function readLine(r: HostUpdateResult, line: string, status: { value: string }): boolean {
  if (line === "") return true;
  const [key = "", ...rest] = line.split(" ");
  const value = rest.join(" ");
  if (key === "id") r.id = ID.test(value) ? value : r.id;
  else if (key === "status") status.value = ["done", "refused", "failed"].includes(value) ? value : status.value;
  else if (key === "reason") r.reason = value.slice(0, 500);
  else if (key === "change") {
    const [name = "", installed = "", next = "", origin = ""] = value.split("\t");
    if (!PACKAGE.test(`${name}=${next}`)) return false;
    r.changes.push({ name, installed, new: next, origin: origin.slice(0, 200) });
  } else if (key === "unit" && UNIT.test(rest[0] ?? ""))
    r.unitStates.push({ unit: rest[0]!, state: (rest[1] ?? "").slice(0, 40) });
  else return false;
  return true;
}

/** Reads a helper's answer; lines it doesn't know make it null, the output after "--- output" is kept as text. */
export function parseResult(text: string): HostUpdateResult | null {
  const mark = "\n--- output\n";
  const at = text.indexOf(mark);
  const head = (at >= 0 ? text.slice(0, at) : text).split("\n");
  const output = at >= 0 ? text.slice(at + mark.length) : "";
  if (head[0] !== "academy-host-update-result 1") return null;
  const r: HostUpdateResult = { id: "", status: "failed", reason: "", changes: [], unitStates: [], output };
  const status = { value: "" };
  if (!head.slice(1).every((line) => readLine(r, line, status))) return null;
  if (!r.id || !status.value) return null;
  r.status = status.value as HostUpdateResult["status"];
  return r;
}

/** Keeps a server's answer to its fetched order; false when the order isn't that server's open one. */
export async function recordResult(db: Db, address: string, r: HostUpdateResult): Promise<boolean> {
  const json = (v: unknown) => db.admin.json(v as never);
  const rows = await db.admin`
    update admin.host_update_orders set state = ${r.status}, reason = ${r.reason || null}, changes = ${json(r.changes)},
      unit_states = ${json(r.unitStates)}, output = ${r.output.slice(0, 65536)}, finished_at = now()
    where id = ${r.id} and address = ${address} and state = 'fetched'
    returning id`;
  return rows.length === 1;
}

/** A server's last orders, newest first. */
export async function ordersOf(db: Db, address: string, limit = 20): Promise<HostUpdateOrder[]> {
  await expireOrders(db);
  const rows = await db.admin<Row[]>`
    select * from admin.host_update_orders where address = ${address} order by created_at desc limit ${limit}`;
  return rows.map(orderOf);
}

/** A row as the driver gives it (columns in camelCase, times as dates). */
type Row = Omit<HostUpdateOrder, "createdAt" | "expiresAt" | "fetchedAt" | "finishedAt"> & {
  createdAt: Date;
  expiresAt: Date;
  fetchedAt: Date | null;
  finishedAt: Date | null;
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);

function orderOf(r: Row): HostUpdateOrder {
  return {
    ...r,
    createdAt: r.createdAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
    fetchedAt: iso(r.fetchedAt),
    finishedAt: iso(r.finishedAt),
  };
}
