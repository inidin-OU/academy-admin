/**
 * A server's shipment of warnings and errors (ADR 0049, ADR 0052): what its shipper read from the
 * journal and its log files, in the common format, sent over the host port with the server's pinned probe certificate
 * (host-update-listener.ts). The server is named as the console knows it at that address, never as a line says, so one
 * server can't speak for another. Each delivery, an empty one too (the shipper's sign of life every five minutes),
 * notes in admin.host_log_shippers when it came, how many lines the shipper had to drop and how many still wait.
 */
import type { IncomingHttpHeaders } from "node:http";
import type { Db } from "./db.js";
import { shippedEvents } from "./ops-events-ingest.js";
import { reportEvents } from "./ops-events-store.js";

/** What became of a shipment: kinds kept and lines skipped; null when it was too large. */
export interface Shipped {
  kinds: number;
  kept: number;
  skipped: number;
}

/** What a shipper says of itself with each delivery: lines it dropped since it was installed, lines still waiting. */
export interface ShipperState {
  dropped: number;
  queued: number;
}

/** A header's whole number, within bounds; 0 when it is missing or not one. */
function count(value: string | string[] | undefined, max: number): number {
  const text = Array.isArray(value) ? value[0] : value;
  return text && /^[0-9]{1,15}$/.test(text) ? Math.min(Number(text), max) : 0;
}

/** The shipper's own counts from its delivery's headers (x-academy-dropped, x-academy-queued). */
export function shipperState(headers: IncomingHttpHeaders): ShipperState {
  return { dropped: count(headers["x-academy-dropped"], 1e15), queued: count(headers["x-academy-queued"], 2e9) };
}

/** The name of the server at this address (its package report's), else the address itself. */
async function serverName(db: Db, address: string): Promise<string> {
  const [row] = await db.admin<{ host: string }[]>`select host from admin.host_packages where address = ${address}`;
  const host = row?.host ?? "";
  return /^[A-Za-z0-9.-]{1,253}$/.test(host) ? host : address;
}

/** Reads a shipment from the server at `address`, writes its kinds to the store and notes the shipper's delivery. */
export async function recordShipped(
  db: Db,
  address: string,
  body: string,
  state: ShipperState = { dropped: 0, queued: 0 },
): Promise<Shipped | null> {
  const shipped = shippedEvents(body, await serverName(db, address));
  if (!shipped) return null;
  const kept = await reportEvents(db.admin, shipped.events);
  const lines = body.split("\n").filter((l) => l.trim()).length;
  await db.admin`
    insert into admin.host_log_shippers (address, dropped, queued, lines)
    values (${address}, ${state.dropped}, ${state.queued}, ${lines})
    on conflict (address) do update set shipped_at = now(), dropped = excluded.dropped, queued = excluded.queued,
      lines = admin.host_log_shippers.lines + excluded.lines`;
  return { kinds: shipped.events.length, kept, skipped: shipped.skipped };
}

/** One server's shipper as the server page shows it: when it last delivered, what it dropped and what waits. */
export interface ShipperHealth {
  shippedAt: string;
  dropped: number;
  queued: number;
  lines: number;
}

/** Every server's shipper by its address. */
export async function shipperHealth(db: Db): Promise<Map<string, ShipperHealth>> {
  const rows = await db.admin<{ address: string; shippedAt: Date; dropped: string; queued: number; lines: string }[]>`
    select address, shipped_at, dropped::text, queued, lines::text from admin.host_log_shippers`;
  return new Map(
    rows.map((r) => [
      r.address,
      { shippedAt: r.shippedAt.toISOString(), dropped: Number(r.dropped), queued: r.queued, lines: Number(r.lines) },
    ]),
  );
}
