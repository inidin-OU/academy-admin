import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { Db } from "./db.js";
import { watch } from "./guard.js";

/*
 * What is installed where (ADR 0012, step S2 of the plan "Images und Sicherheitswache"): after each
 * successful update an application reports its release's production packages and the components its update
 * put on the server (platform.server_inventory), and a lab node reports the packages of each image it built
 * (platform.lab_image_packages, written by the portal). Only names and versions. The console shows them
 * under Server → Installed; the security watch (S3) checks them against the known advisories.
 */

export interface InventoryItem {
  kind: "package" | "component";
  /** npm, PyPI, Debian, Go, … for a package; the component's own name space (node, gvisor, …) otherwise. */
  ecosystem: string;
  name: string;
  version: string;
}

const isLink = (p: string) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return true;
  }
};
const readJson = (p: string): { name?: unknown; version?: unknown } | null => {
  try {
    return JSON.parse(readFileSync(p, "utf8")) as { name?: unknown; version?: unknown };
  } catch {
    return null;
  }
};

/**
 * The npm packages a pnpm install put into `<root>/node_modules/.pnpm`: in each store entry, the package
 * itself is the one folder that is not a link (its dependencies are links beside it). The workspace's own
 * packages are not in the store and not listed. Each name and version once, sorted.
 */
export function npmPackages(root: string): InventoryItem[] {
  const store = join(root, "node_modules", ".pnpm");
  let entries: string[];
  try {
    entries = readdirSync(store);
  } catch {
    return [];
  }
  const seen = new Map<string, InventoryItem>();
  const take = (dir: string) => {
    if (isLink(dir)) return;
    const pkg = readJson(join(dir, "package.json"));
    if (typeof pkg?.name !== "string" || typeof pkg.version !== "string") return;
    seen.set(`${pkg.name}@${pkg.version}`, { kind: "package", ecosystem: "npm", name: pkg.name, version: pkg.version });
  };
  for (const entry of entries) {
    const modules = join(store, entry, "node_modules");
    let names: string[];
    try {
      names = readdirSync(modules);
    } catch {
      continue;
    }
    for (const name of names) {
      const dir = join(modules, name);
      if (!name.startsWith("@")) take(dir);
      else if (!isLink(dir)) for (const inner of readdirSync(dir)) take(join(dir, inner));
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** The Node that runs this: the server's runtime. */
export const nodeComponent = (): InventoryItem => ({
  kind: "component",
  ecosystem: "node",
  name: "node",
  version: process.versions.node,
});

// Columns come camel-cased (db.ts createSql); the items are jsonb as written.
interface ServerRow {
  host: string;
  app: string;
  releaseCommit: string | null;
  items: InventoryItem[];
  recordedAt: Date;
}
interface LabRow {
  nodeId: string;
  nodeName: string | null;
  imageKey: string;
  imageTitle: string;
  tenantId: string | null;
  versionNumber: number;
  active: boolean;
  items: InventoryItem[];
  recordedAt: Date;
}

export function inventoryRoutes(app: FastifyInstance, db: Db) {
  const sql = db.core;
  /** Every server's applications and every lab node's images, each with what is installed. */
  app.get("/api/server/inventory", { preHandler: watch }, async () => {
    const servers = await sql<ServerRow[]>`
      select host, app, release_commit, items, recorded_at from server_inventory order by host, app`;
    const labs = await sql<LabRow[]>`
      select p.node_id, n.name as node_name, i.key as image_key, i.title as image_title, i.tenant_id,
             v.number as version_number, coalesce(ni.active_version = p.version_id, false) as active,
             p.items, p.recorded_at
        from lab_image_packages p
        join lab_image_versions v on v.id = p.version_id
        join lab_images i on i.id = v.image_id
        left join lab_nodes n on n.id = p.node_id
        left join lab_node_images ni on ni.node_id = p.node_id and ni.image_id = i.id
       order by n.name nulls last, i.key, v.number desc`;
    return {
      servers: servers.map((r) => ({
        host: r.host,
        app: r.app,
        commit: r.releaseCommit,
        recordedAt: r.recordedAt.toISOString(),
        items: r.items,
      })),
      labs: labs.map((r) => ({
        nodeId: r.nodeId,
        node: r.nodeName,
        image: r.imageKey,
        title: r.imageTitle,
        organisation: r.tenantId !== null,
        version: r.versionNumber,
        active: r.active,
        recordedAt: r.recordedAt.toISOString(),
        items: r.items,
      })),
    };
  });
}
