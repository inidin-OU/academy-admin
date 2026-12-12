/**
 * What the security watch (ADR 0013) looks at, and how it asks: every place with what is installed there (a server's
 * application, a lab node's image version, and since ADR 0027 a server's own system), the findings it keeps of them,
 * and the one way it reads JSON from OSV and nodejs.org. security-watch.ts runs the watch; security-hosts.ts checks
 * the servers' own Debian packages.
 */
import type { Db } from "./db.js";
import type { InventoryItem } from "./inventory.js";
import type { Severity } from "./security-osv.js";

/** OSV's API, where the watch reads the known advisories. */
export const OSV = "https://api.osv.dev/v1";
const TIMEOUT_MS = 30_000;

/** How the watch reaches the outside world (fetch, or a test's stand-in). */
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** A place with what is installed there; keyPrefix makes its findings' keys. */
export interface Place {
  scope: "server" | "lab";
  keyPrefix: string;
  place: string;
  host: string | null;
  app: string | null;
  nodeId: string | null;
  versionId: string | null;
  items: InventoryItem[];
}

/** One advisory about one package at one place. */
export interface Finding {
  key: string;
  place: Place;
  ecosystem: string;
  package: string;
  version: string;
  advisory: string;
  aliases: string[];
  severity: Severity;
  summary: string | null;
  fixed: string[];
}

/** A server's own system as a place (ADR 0027): its findings are about its Debian packages and components. */
export const systemPlace = (address: string, host: string, items: InventoryItem[]): Place => ({
  scope: "server",
  keyPrefix: `server|${address}|system`,
  place: `${host} (${address}) · system`,
  host,
  app: "system",
  nodeId: null,
  versionId: null,
  items,
});

/**
 * Every place with what is installed there. A server's own system brings only its components (docker,
 * containerd) here: its Debian packages are checked apart (security-hosts.ts), by the updates apt offers.
 */
export async function places(db: Db): Promise<Place[]> {
  const servers = await db.admin<{ host: string; app: string; items: InventoryItem[] }[]>`
    select host, app, items from platform.server_inventory order by host, app`;
  const labs = await db.admin<
    { nodeId: string; versionId: string; node: string | null; title: string; number: number; items: InventoryItem[] }[]
  >`
    select p.node_id, p.version_id, n.name as node, i.title, v.number, p.items
      from platform.lab_image_packages p
      join platform.lab_image_versions v on v.id = p.version_id
      join platform.lab_images i on i.id = v.image_id
      left join platform.lab_nodes n on n.id = p.node_id
     order by n.name nulls last, i.key, v.number`;
  const systems = await db.admin<{ address: string; host: string; components: { name: string; version: string }[] }[]>`
    select address, host, components from admin.host_packages order by host, address`;
  return [
    ...servers.map((s) => ({
      scope: "server" as const,
      keyPrefix: `server|${s.host}|${s.app}`,
      place: `${s.host} · ${s.app}`,
      host: s.host,
      app: s.app,
      nodeId: null,
      versionId: null,
      items: s.items,
    })),
    ...labs.map((l) => ({
      scope: "lab" as const,
      keyPrefix: `lab|${l.nodeId}|${l.versionId}`,
      place: `${l.node ?? l.nodeId.slice(0, 8)} · ${l.title} v${l.number}`,
      host: null,
      app: null,
      nodeId: l.nodeId,
      versionId: l.versionId,
      items: l.items,
    })),
    ...systems.map((s) =>
      systemPlace(
        s.address,
        s.host,
        s.components.map((c) => ({ kind: "component" as const, ecosystem: c.name, name: c.name, version: c.version })),
      ),
    ),
  ];
}

/** JSON from OSV or nodejs.org: GET, or POST with a body; no redirects, half a minute at most. */
export const json = async <T>(fetch: Fetcher, url: string, body?: unknown): Promise<T> => {
  const r = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "user-agent": "AcademyAdmin/1.0 (security watch)",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return (await r.json()) as T;
};
