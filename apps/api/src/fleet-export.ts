// The fleet's export of the operating numbers in the Prometheus text format, for the fleet agent's vmagent.
import { createServer, type Server } from "node:http";
import tls from "node:tls";
import type { Db, Sql } from "./db.js";
import { thirdPartyTls } from "./pq-tls.js";
import { operationPeriod } from "./time/operation.js";
import { hostsOf, ROLES, type Sample as ServerSample } from "./server-status.js";

/**
 * The fleet's export (the portal's ADR 0396, moved to the console by its ADR 0001): the operating
 * numbers in the Prometheus text format, on a loopback address only, for the fleet agent's vmagent.
 * It reads two sources and nothing else:
 *  - the portal's ops_* views (migration 0429 there) through the console's core connection: they run
 *    with their owner's rights and give counts, ages and fixed words only;
 *  - every server as the console read its host probe (admin.server_samples): named by its role and
 *    a number, never by its address or host name.
 * No HTTP or AI counters: the export watches whether the system works.
 * Every metric name and label value passes the fixed lists below; anything else is dropped and
 * counted (academy_exporter_dropped_total), the first of the fleet's three filters.
 */

type Rule = readonly string[] | RegExp;

export const LABEL_RULES: Record<string, Rule> = {
  component: ["api_ready", "database", "views", "servers", "tls"],
  state: ["ok", "failing", "unchecked"],
  quantile: ["0.5", "0.95"],
  table: /^[a-z_][a-z0-9_]{0,62}$/,
  // The queues of ops_queues. A pattern, not quoted words: the core role's grants are read from the
  // code (core-grants.ts), and a quoted table name would grant the table itself.
  queue:
    /^(outbox|platform_jobs(_failed)?|webhook_deliveries(_failed)?|kit_jobs(_failed)?|videos_(processing|failed)|erasure_replays|lab_execs)$/,
  node: /^[0-9a-f]{8}$/,
  pool: ["shared", "own"],
  status: ["active", "draining", "running", "passed", "failed", "none"],
  version: /^[0-9A-Za-z.+-]{1,40}$/,
  phase: ["none", "announced", "warning", "locked", "testing"],
  name: /^[0-9]{4}_[a-z0-9_]{1,80}\.sql$/,
  vendor: ["anthropic", "openai", "mistral", "gemini", "compatible", "azure", "other"],
  scope: ["platform", "organisation"],
  // A server's role, or the role of a host whose certificate is watched.
  role: [...ROLES, "other", "api", "content", "docs", "git", "preview", "rtc", "relay", "site"],
  server: /^(portal|admin|web|db|lab|live|other)-[0-9]{1,3}$/,
  mount: ["/", "/data", "/var", "/srv", "/opt", "/home", "/boot", "other"],
  repo: ["portal", "admin", "site"],
  commit: /^[0-9a-f]{40}$/,
};

export const METRICS: Record<string, { type: "gauge" | "counter"; help: string; labels: readonly string[] }> = {
  academy_up: { type: "gauge", help: "1 when the component answers", labels: ["component"] },
  academy_tls_cert_expiry_seconds: {
    type: "gauge",
    help: "Seconds until the certificate of a host role expires",
    labels: ["role"],
  },
  academy_tls_cert_valid: {
    type: "gauge",
    help: "1 when the certificate's chain and name are valid",
    labels: ["role"],
  },
  academy_exporter_source_ok: {
    type: "gauge",
    help: "1 when the exporter could read the source",
    labels: ["component"],
  },
  academy_exporter_dropped_total: {
    type: "counter",
    help: "Samples dropped because a name or a label value was not allowed",
    labels: [],
  },
  academy_db_size_bytes: { type: "gauge", help: "Database size", labels: [] },
  academy_db_connections: { type: "gauge", help: "Open database connections", labels: [] },
  academy_db_max_connections: { type: "gauge", help: "Allowed database connections", labels: [] },
  academy_db_oldest_transaction_seconds: { type: "gauge", help: "Age of the oldest open transaction", labels: [] },
  academy_db_waiting_locks: { type: "gauge", help: "Locks waiting to be granted", labels: [] },
  academy_db_deadlocks_total: { type: "counter", help: "Deadlocks since the statistics were reset", labels: [] },
  academy_db_transaction_id_age: { type: "gauge", help: "Transaction id age of the database (wraparound)", labels: [] },
  academy_db_cache_hit_ratio: { type: "gauge", help: "Share of blocks read from the cache", labels: [] },
  academy_db_table_size_bytes: { type: "gauge", help: "Size of the ten largest tables", labels: ["table"] },
  academy_migration_latest_info: { type: "gauge", help: "The newest migration applied", labels: ["name"] },
  academy_queue_open: { type: "gauge", help: "Open entries per queue", labels: ["queue"] },
  academy_queue_oldest_seconds: { type: "gauge", help: "Age of the oldest open entry per queue", labels: ["queue"] },
  academy_lab_node_info: {
    type: "gauge",
    help: "A lab node (8-character id prefix)",
    labels: ["node", "pool", "status", "version"],
  },
  academy_lab_node_heartbeat_age_seconds: {
    type: "gauge",
    help: "Seconds since the node's last heartbeat",
    labels: ["node"],
  },
  academy_lab_node_load_per_cpu: { type: "gauge", help: "The node's load per core", labels: ["node"] },
  academy_lab_node_memory_used_ratio: { type: "gauge", help: "The node's memory in use", labels: ["node"] },
  academy_lab_node_disk_used_ratio: { type: "gauge", help: "The node's disk in use", labels: ["node"] },
  academy_lab_node_sessions_peak_hour: {
    type: "gauge",
    help: "Peak lab sessions in the last hour, rounded down to fives",
    labels: ["node"],
  },
  academy_lab_node_running_peak_hour: {
    type: "gauge",
    help: "Peak runs in the last hour, rounded down to fives",
    labels: ["node"],
  },
  academy_lab_start_refused_last_hour: { type: "gauge", help: "Lab starts refused in the last hour", labels: [] },
  academy_lab_start_wait_seconds: {
    type: "gauge",
    help: "Wait until a lab session was ready, last hour",
    labels: ["quantile"],
  },
  academy_ai_connections: {
    type: "gauge",
    help: "AI connections per vendor, scope and state",
    labels: ["vendor", "scope", "state"],
  },
  academy_ai_connection_oldest_check_seconds: {
    type: "gauge",
    help: "Age of the oldest check of these connections",
    labels: ["vendor", "scope", "state"],
  },
  academy_ai_budget_used_ratio: { type: "gauge", help: "Share of the monthly AI budgets used", labels: ["scope"] },
  academy_restore_check_last_status: {
    type: "gauge",
    help: "1 for the status of the latest restore check",
    labels: ["status"],
  },
  academy_restore_check_last_passed_timestamp_seconds: {
    type: "gauge",
    help: "When a restore check last passed",
    labels: [],
  },
  academy_restore_check_failed_35d: { type: "gauge", help: "Failed restore checks in the last 35 days", labels: [] },
  academy_maintenance_phase: { type: "gauge", help: "1 for the current maintenance phase", labels: ["phase"] },
  academy_deploys_waiting: { type: "gauge", help: "Deploys waiting for a maintenance window", labels: [] },
  academy_server_up: {
    type: "gauge",
    help: "1 when the server's host probe answered at the last read",
    labels: ["role", "server"],
  },
  academy_server_sample_age_seconds: {
    type: "gauge",
    help: "Seconds since the console last read the server's probe",
    labels: ["role", "server"],
  },
  academy_server_load_per_cpu: {
    type: "gauge",
    help: "The server's 5-minute load per core",
    labels: ["role", "server"],
  },
  academy_server_memory_used_ratio: { type: "gauge", help: "The server's memory in use", labels: ["role", "server"] },
  academy_server_disk_used_ratio: {
    type: "gauge",
    help: "Disk in use per mount (the fullest of the others as other)",
    labels: ["role", "server", "mount"],
  },
  academy_server_units_failed: {
    type: "gauge",
    help: "Units of the server in the state failed",
    labels: ["role", "server"],
  },
  academy_server_data_dir_free_bytes: {
    type: "gauge",
    help: "Free space on the server's data disk",
    labels: ["role", "server"],
  },
  academy_server_data_folders_off_disk: {
    type: "gauge",
    help: "Data folders of the server not on its data disk",
    labels: ["role", "server"],
  },
  academy_server_release_info: {
    type: "gauge",
    help: "The commit of a repository that runs on the server",
    labels: ["role", "server", "repo", "commit"],
  },
  academy_redis_tls_up: {
    type: "gauge",
    help: "1 when Redis answers on its TLS port with the database server's certificate",
    labels: [],
  },
};

export interface Sample {
  name: string;
  labels?: Record<string, string>;
  value: number;
}

const escape = (v: string) => v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');
export function allowed(label: string, value: string): boolean {
  const rule = LABEL_RULES[label];
  if (!rule) return false;
  return Array.isArray(rule) ? (rule as readonly string[]).includes(value) : (rule as RegExp).test(value);
}
/** A known metric, exactly its labels, allowed values, a finite number. */
export function sampleAllowed(s: Sample): boolean {
  const spec = METRICS[s.name];
  if (!spec || !Number.isFinite(s.value)) return false;
  const labels = Object.keys(s.labels ?? {});
  if (labels.length !== spec.labels.length || !spec.labels.every((l) => labels.includes(l))) return false;
  return Object.entries(s.labels ?? {}).every(([k, v]) => allowed(k, v));
}
/** The samples that pass, as text; and how many were dropped. */
export function render(samples: Sample[]): { text: string; dropped: number } {
  const byName = new Map<string, Sample[]>();
  let dropped = 0;
  for (const s of samples) {
    if (!sampleAllowed(s)) {
      dropped++;
      continue;
    }
    byName.set(s.name, [...(byName.get(s.name) ?? []), s]);
  }
  const lines: string[] = [];
  for (const [name, list] of byName) {
    const spec = METRICS[name]!;
    lines.push(`# HELP ${name} ${spec.help}`, `# TYPE ${name} ${spec.type}`);
    for (const s of list) {
      const labels = Object.entries(s.labels ?? {});
      lines.push(
        `${name}${labels.length ? `{${labels.map(([k, v]) => `${k}="${escape(v)}"`).join(",")}}` : ""} ${s.value}`,
      );
    }
  }
  lines.push(
    "# HELP academy_exporter_dropped_total Samples dropped because a name or a label value was not allowed",
    "# TYPE academy_exporter_dropped_total counter",
    `academy_exporter_dropped_total ${dropped}`,
  );
  return { text: lines.join("\n") + "\n", dropped };
}

const n = (v: unknown): number => (typeof v === "number" ? v : Number(v));
const col = (row: Record<string, unknown>, name: string): unknown =>
  name in row ? row[name] : row[name.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase())];

/** The database, as academy_monitor sees it through ops_database, ops_table_sizes and ops_migrations. */
export async function database(sql: Sql): Promise<Sample[]> {
  const out: Sample[] = [];
  const [db] = await sql`select * from ops_database`;
  if (db) {
    for (const [metric, column] of [
      ["academy_db_size_bytes", "size_bytes"],
      ["academy_db_connections", "connections"],
      ["academy_db_max_connections", "max_connections"],
      ["academy_db_oldest_transaction_seconds", "oldest_transaction_seconds"],
      ["academy_db_waiting_locks", "waiting_locks"],
      ["academy_db_deadlocks_total", "deadlocks_total"],
      ["academy_db_transaction_id_age", "transaction_id_age"],
      ["academy_db_cache_hit_ratio", "cache_hit_ratio"],
    ] as const)
      out.push({ name: metric, value: n(col(db, column)) });
  }
  for (const t of await sql`select table_name, bytes from ops_table_sizes`)
    out.push({
      name: "academy_db_table_size_bytes",
      labels: { table: String(col(t, "table_name")) },
      value: n(col(t, "bytes")),
    });
  const [m] = await sql`select latest from ops_migrations`;
  if (m?.latest)
    out.push({ name: "academy_migration_latest_info", labels: { name: String(col(m, "latest")) }, value: 1 });
  return out;
}

/** The AI connections and budgets: the platform's from the console's own tables, the organisations' from the portal's views (ADR 0467). */
async function aiSamples(sql: Sql): Promise<Sample[]> {
  const out: Sample[] = [];
  const platformConnections = await sql`
    select case when vendor in ('anthropic', 'openai', 'mistral', 'gemini', 'compatible', 'azure') then vendor else 'other' end as vendor,
      'platform' as scope,
      case when checked_at is null then 'unchecked' when check_error is null then 'ok' else 'failing' end as state,
      count(*)::float8 as connections,
      coalesce(max(extract(epoch from now() - checked_at)), -1)::float8 as oldest_check_seconds
    from platform.ai_connections group by 1, 3`;
  const organisationConnections =
    await sql`select vendor, scope, state, connections, oldest_check_seconds from ops_ai_connections where scope = 'organisation'`;
  for (const c of [...platformConnections, ...organisationConnections]) {
    const labels = { vendor: String(col(c, "vendor")), scope: String(col(c, "scope")), state: String(col(c, "state")) };
    out.push({ name: "academy_ai_connections", labels, value: n(col(c, "connections")) });
    out.push({ name: "academy_ai_connection_oldest_check_seconds", labels, value: n(col(c, "oldest_check_seconds")) });
  }
  // The share of the platform's monthly budgets used this month (only where a budget is set), from its own table and the usage rows;
  // the platform's month (the portal's ADR 0535, stage 1).
  const month = operationPeriod("month");
  const [pb] = await sql`
    select b.budget, coalesce(u.spent, 0) as spent
    from (select sum(monthly_budget_eur)::float8 as budget from platform.ai_connections where monthly_budget_eur > 0) b
    left join (select sum(u.cost_eur)::float8 as spent from ai_usage u join platform.ai_connections c on c.id = u.connection_id
      where u.created_at >= ${month.start} and u.created_at < ${month.next} and c.monthly_budget_eur > 0) u on true`;
  const budgets = [
    ...(pb && col(pb, "budget") !== null
      ? [{ scope: "platform", used_ratio: n(col(pb, "spent")) / n(col(pb, "budget")) }]
      : []),
    ...(await sql`select scope, used_ratio from ops_ai_budget where scope = 'organisation'`),
  ];
  for (const b of budgets) {
    out.push({
      name: "academy_ai_budget_used_ratio",
      labels: { scope: String(col(b, "scope")) },
      value: n(col(b, "used_ratio")),
    });
  }
  return out;
}

/** The queues, lab nodes and starts, AI connections, restore checks and maintenance, from their ops_* views. */
export async function views(sql: Sql): Promise<Sample[]> {
  const out: Sample[] = [];
  for (const q of await sql`select queue, open, oldest_seconds from ops_queues`) {
    out.push({ name: "academy_queue_open", labels: { queue: String(col(q, "queue")) }, value: n(col(q, "open")) });
    out.push({
      name: "academy_queue_oldest_seconds",
      labels: { queue: String(col(q, "queue")) },
      value: n(col(q, "oldest_seconds")),
    });
  }
  for (const node of await sql`select * from ops_lab_nodes`) {
    const id = String(col(node, "node"));
    out.push({
      name: "academy_lab_node_info",
      labels: {
        node: id,
        pool: String(col(node, "pool")),
        status: String(col(node, "status")),
        version: String(col(node, "version")),
      },
      value: 1,
    });
    out.push({
      name: "academy_lab_node_heartbeat_age_seconds",
      labels: { node: id },
      value: n(col(node, "heartbeat_age_seconds")),
    });
    for (const [metric, column] of [
      ["academy_lab_node_load_per_cpu", "load_per_cpu"],
      ["academy_lab_node_memory_used_ratio", "memory_used_ratio"],
      ["academy_lab_node_disk_used_ratio", "disk_used_ratio"],
      ["academy_lab_node_sessions_peak_hour", "sessions_peak_hour"],
      ["academy_lab_node_running_peak_hour", "running_peak_hour"],
    ] as const) {
      const v = col(node, column);
      if (v !== null && v !== undefined) out.push({ name: metric, labels: { node: id }, value: n(v) });
    }
  }
  const [starts] = await sql`select * from ops_lab_starts`;
  if (starts) {
    out.push({ name: "academy_lab_start_refused_last_hour", value: n(col(starts, "refused_last_hour")) });
    out.push({
      name: "academy_lab_start_wait_seconds",
      labels: { quantile: "0.5" },
      value: n(col(starts, "wait_median_seconds")),
    });
    out.push({
      name: "academy_lab_start_wait_seconds",
      labels: { quantile: "0.95" },
      value: n(col(starts, "wait_slow_seconds")),
    });
  }
  out.push(...(await aiSamples(sql)));
  const [r] = await sql`select * from ops_restore_checks`;
  if (r) {
    out.push({
      name: "academy_restore_check_last_status",
      labels: { status: String(col(r, "last_status")) },
      value: 1,
    });
    out.push({ name: "academy_restore_check_last_passed_timestamp_seconds", value: n(col(r, "last_passed_epoch")) });
    out.push({ name: "academy_restore_check_failed_35d", value: n(col(r, "failed_recent")) });
  }
  const [mt] = await sql`select * from ops_maintenance`;
  if (mt) {
    out.push({ name: "academy_maintenance_phase", labels: { phase: String(col(mt, "phase")) }, value: 1 });
    out.push({ name: "academy_deploys_waiting", value: n(col(mt, "deploys_waiting")) });
  }
  return out;
}

const MOUNTS = ["/", "/data", "/var", "/srv", "/opt", "/home", "/boot"];

/** Every server as the console read its probe: by its first role and a number in the order of its address. */
export function servers(samples: ServerSample[], now = Date.now()): Sample[] {
  const out: Sample[] = [];
  const hosts = hostsOf(samples, now);
  const order = (a: string) =>
    a
      .split(".")
      .map((x) => x.padStart(3, "0"))
      .join(".");
  const counted = new Map<string, number>();
  for (const h of [...hosts].sort((a, b) => order(a.address).localeCompare(order(b.address)))) {
    const role = (ROLES as readonly string[]).includes(h.roles[0] ?? "") ? h.roles[0]! : "other";
    const index = (counted.get(role) ?? 0) + 1;
    counted.set(role, index);
    const labels = { role, server: `${role}-${index}` };
    const sample = samples.find((s) => s.address === h.address)!;
    out.push({ name: "academy_server_up", labels, value: h.reachable ? 1 : 0 });
    out.push({
      name: "academy_server_sample_age_seconds",
      labels,
      value: Math.round((now - sample.sampledAt.getTime()) / 1000),
    });
    if (!h.reachable) continue;
    const check = (metric: string, detail: string | null = null) =>
      h.checks.find((c) => c.metric === metric && c.detail === detail)?.value;
    const load = check("load"),
      memory = check("memory");
    if (load !== undefined) out.push({ name: "academy_server_load_per_cpu", labels, value: load });
    if (memory !== undefined) out.push({ name: "academy_server_memory_used_ratio", labels, value: memory });
    let other: number | null = null;
    for (const c of h.checks.filter((x) => x.metric === "disk")) {
      if (MOUNTS.includes(c.detail ?? ""))
        out.push({ name: "academy_server_disk_used_ratio", labels: { ...labels, mount: c.detail! }, value: c.value });
      else other = Math.max(other ?? 0, c.value);
    }
    if (other !== null)
      out.push({ name: "academy_server_disk_used_ratio", labels: { ...labels, mount: "other" }, value: other });
    out.push({ name: "academy_server_units_failed", labels, value: h.failedServices.length });
    for (const d of h.dataDirs) out.push({ name: "academy_server_data_dir_free_bytes", labels, value: d.freeBytes });
    if (h.dataFolders.length)
      out.push({
        name: "academy_server_data_folders_off_disk",
        labels,
        value: h.dataFolders.filter((f) => !f.onDataDir).length,
      });
    for (const r of h.releases)
      out.push({
        name: "academy_server_release_info",
        labels: { ...labels, repo: r.repo, commit: r.commit },
        value: 1,
      });
    if (h.redis) out.push({ name: "academy_redis_tls_up", value: h.redis.reachable ? 1 : 0 });
  }
  return out;
}

/** Runs one source; a failing one reports 0 for its component and adds nothing else. */
async function source(component: string, out: Sample[], run: () => Promise<Sample[]>): Promise<void> {
  try {
    out.push(...(await run()), { name: "academy_exporter_source_ok", labels: { component }, value: 1 });
  } catch {
    out.push({ name: "academy_exporter_source_ok", labels: { component }, value: 0 });
  }
}

/**
 * A host's certificate: seconds until it expires, and whether chain and name are valid. TLS 1.3, the
 * post-quantum hybrid first (ADR 0030); a host that falls back is logged, its certificate still read.
 */
export function certificate(host: string, port: number): Promise<{ expirySeconds: number; valid: boolean }> {
  return new Promise((resolve, reject) => {
    const options = thirdPartyTls({ host, port, servername: host, rejectUnauthorized: false, timeout: 5000 });
    const socket = tls.connect(options, () => {
      const cert = socket.getPeerCertificate();
      const valid = socket.authorized;
      socket.end();
      if (!cert?.valid_to) return reject(new Error("no certificate"));
      resolve({ expirySeconds: Math.round((Date.parse(cert.valid_to) - Date.now()) / 1000), valid });
    });
    socket.on("timeout", () => socket.destroy(new Error("timeout")));
    socket.on("error", reject);
  });
}

export interface ExportTargets {
  /** The portal API's /readyz, e.g. https://api.academy.example.com/readyz; null: none. */
  readyUrl: string | null;
  /** The certificates to watch, by role (FLEET_EXPORTER_TLS: "portal=academy.example.com api=api.academy.example.com"). */
  tls: { role: string; host: string; port: number }[];
}

/** FLEET_EXPORTER_TLS: role=host[:port] pairs, separated by spaces. */
export function parseTlsTargets(raw: string | undefined): ExportTargets["tls"] {
  return (raw ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((pair) => {
      const m = /^([a-z]+)=([A-Za-z0-9.-]{1,253})(?::(\d{2,5}))?$/.exec(pair);
      if (!m) throw new Error(`FLEET_EXPORTER_TLS: "${pair}" is not role=host[:port]`);
      return { role: m[1]!, host: m[2]!, port: m[3] ? Number(m[3]) : 443 };
    });
}

/** Every metric of one scrape: the servers as their probes said, the portal API's readiness and the certificates. */
export async function collect(
  db: Db,
  targets: ExportTargets = { readyUrl: null, tls: [] },
  fetcher: typeof fetch = fetch,
): Promise<Sample[]> {
  const out: Sample[] = [];
  if (targets.readyUrl) {
    const ok = await fetcher(targets.readyUrl, { signal: AbortSignal.timeout(3000), redirect: "manual" }).then(
      (r) => (r.status >= 200 && r.status < 400 ? 1 : 0),
      () => 0,
    );
    out.push({ name: "academy_up", labels: { component: "api_ready" }, value: ok });
  }
  if (targets.tls.length) {
    await source("tls", out, async () => {
      const certs: Sample[] = [];
      for (const t of targets.tls) {
        // swallow-ok: a certificate that can't be read is the metric's 0 (not valid), which is the alert itself
        const c = await certificate(t.host, t.port).catch(() => null);
        certs.push({ name: "academy_tls_cert_valid", labels: { role: t.role }, value: c?.valid ? 1 : 0 });
        if (c)
          certs.push({ name: "academy_tls_cert_expiry_seconds", labels: { role: t.role }, value: c.expirySeconds });
      }
      return certs;
    });
  }
  await source("database", out, () => database(db.core));
  await source("views", out, () => views(db.core));
  await source("servers", out, async () =>
    servers(await db.admin<ServerSample[]>`select address, sampled_at, data from admin.server_samples`),
  );
  return out;
}

/** The loopback address it answers on: 127.0.0.1 or ::1 with a port, nothing else. */
export function loopback(listen: string): { host: string; port: number } {
  const m = /^(127\.0\.0\.1|\[::1\]):(\d{2,5})$/.exec(listen);
  if (!m) throw new Error(`FLEET_EXPORTER_LISTEN must be 127.0.0.1:<port> or [::1]:<port>, not ${listen}`);
  return { host: m[1] === "[::1]" ? "::1" : m[1]!, port: Number(m[2]) };
}

/** GET /metrics on the loopback address; everything else is 404. */
export function startFleetExport(
  db: Db,
  listen: string,
  log: { error(obj: unknown, msg?: string): void },
  targets?: ExportTargets,
): Server {
  const { host, port } = loopback(listen);
  const server = createServer((req, res) => {
    if (req.method !== "GET" || req.url !== "/metrics") {
      res.writeHead(404).end();
      return;
    }
    collect(db, targets).then(
      (s) => {
        res.writeHead(200, { "content-type": "text/plain; version=0.0.4" }).end(render(s).text);
      },
      (err: unknown) => {
        log.error({ err }, "fleet export failed");
        res.writeHead(500).end();
      },
    );
  });
  server.listen(port, host);
  return server;
}
