import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import type { InventoryItem } from "./inventory.js";
import { sendAsConsole } from "./mail-send.js";
import { handOrgFindings } from "./org-findings.js";
import {
  debianRelease,
  fixedOf,
  ignored,
  nodeSecurityAfter,
  RANK,
  severityOf,
  targetOf,
  type Severity,
  type Target,
  type Vuln,
} from "./security-osv.js";

/*
 * The security watch (ADR 0013, step S3 of the plan "Images und Sicherheitswache"): once a day the console
 * checks what is installed where (ADR 0012) against the known advisories (api.osv.dev) and Node's security
 * releases (nodejs.org). It keeps each finding per advisory, package and place, resolves what is no longer
 * there, and mails each new high or critical finding once; a critical one still open after seven days once
 * more. Only package names and versions leave the console.
 */

const OSV = "https://api.osv.dev/v1";
const NODE_RELEASES = "https://nodejs.org/dist/index.json";
const TIMEOUT_MS = 30_000;
const BATCH = 500;
const MAX_ADVISORIES = 3000;
/** At most this many lines in one mail; the page has them all. */
const MAIL_LINES = 50;

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
export interface WatchDeps {
  fetch: Fetcher;
  /** One mail to one address. */
  send: (to: string, subject: string, text: string, html: string) => Promise<void>;
  /** The page the mails link to. */
  page: string;
}

interface Place {
  scope: "server" | "lab";
  keyPrefix: string;
  place: string;
  host: string | null;
  app: string | null;
  nodeId: string | null;
  versionId: string | null;
  items: InventoryItem[];
}

/** Every place with what is installed there. */
async function places(db: Db): Promise<Place[]> {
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
  ];
}

const json = async <T>(fetch: Fetcher, url: string, body?: unknown): Promise<T> => {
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

const targetKey = (t: Target) => `${t.ecosystem}|${t.name}|${t.version}`;

/** The advisories' ids per package, through OSV's batch query (its pages followed). */
async function advisoryIds(fetch: Fetcher, targets: Target[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (let i = 0; i < targets.length; i += BATCH) {
    let open = targets.slice(i, i + BATCH).map((t) => ({ t, token: undefined as string | undefined }));
    for (let round = 0; open.length && round < 10; round++) {
      const res = await json<{ results: { vulns?: { id: string }[]; next_page_token?: string }[] }>(
        fetch,
        `${OSV}/querybatch`,
        {
          queries: open.map(({ t, token }) => ({
            package: { ecosystem: t.ecosystem, name: t.name },
            version: t.version,
            ...(token ? { page_token: token } : {}),
          })),
        },
      );
      const next: typeof open = [];
      res.results.forEach((r, n) => {
        const item = open[n];
        if (!item) return;
        const t = item.t;
        const ids = out.get(targetKey(t)) ?? [];
        ids.push(...(r.vulns ?? []).map((v) => v.id));
        out.set(targetKey(t), ids);
        if (r.next_page_token) next.push({ t, token: r.next_page_token });
      });
      open = next;
    }
  }
  return out;
}

/** The full records, eight at a time. */
async function records(fetch: Fetcher, ids: string[]): Promise<Map<string, Vuln>> {
  const out = new Map<string, Vuln>();
  const queue = [...ids];
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift())
      out.set(id, await json<Vuln>(fetch, `${OSV}/vulns/${encodeURIComponent(id)}`));
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return out;
}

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

/** What the advisories and Node's releases say about every place. */
export async function findings(
  db: Db,
  fetch: Fetcher,
): Promise<{ list: Finding[]; packages: number; advisories: number }> {
  const all = await places(db);
  const wanted = new Map<string, Target>();
  const perPlace = all.map((p) => {
    const release = debianRelease(p.items);
    const targets = p.items.map((i) => targetOf(i, release)).filter((t): t is Target => t !== null);
    for (const t of targets) wanted.set(targetKey(t), t);
    return { p, targets };
  });
  const ids = await advisoryIds(fetch, [...wanted.values()]);
  const unique = [...new Set([...ids.values()].flat())];
  if (unique.length > MAX_ADVISORIES)
    throw new Error(`${unique.length} advisories, more than the ${MAX_ADVISORIES} one run reads`);
  const vulns = await records(fetch, unique);
  const list: Finding[] = [];
  for (const { p, targets } of perPlace)
    for (const t of targets)
      for (const id of ids.get(targetKey(t)) ?? []) {
        const v = vulns.get(id);
        if (!v || ignored(v, t)) continue;
        list.push({
          key: `${p.keyPrefix}|${t.ecosystem}|${t.name}|${t.version}|${id}`,
          place: p,
          ecosystem: t.ecosystem,
          package: t.name,
          version: t.version,
          advisory: id,
          aliases: (v.aliases ?? []).slice(0, 20),
          severity: severityOf(v, t),
          summary: (v.summary ?? v.details ?? "").slice(0, 500) || null,
          fixed: fixedOf(v, t).slice(0, 20),
        });
      }
  // Node: a security release of its line after the one a server runs.
  const nodes = all.flatMap((p) =>
    p.items.filter((i) => i.kind === "component" && i.name === "node").map((i) => ({ p, i })),
  );
  if (nodes.length) {
    const releases = await json<{ version: string; security?: boolean }[]>(fetch, NODE_RELEASES);
    for (const { p, i } of nodes) {
      const due = nodeSecurityAfter(releases, i.version);
      if (due)
        list.push({
          key: `${p.keyPrefix}|node|node|${i.version}|node-security-${due}`,
          place: p,
          ecosystem: "node",
          package: "node",
          version: i.version,
          advisory: `Node.js ${due}`,
          aliases: [],
          severity: "high",
          summary: `Node.js ${due} is a security release of the line this server runs.`,
          fixed: [due],
        });
    }
  }
  return { list, packages: wanted.size, advisories: unique.length };
}

const line = (f: {
  severity: string;
  ecosystem: string;
  package: string;
  version: string;
  place: string;
  advisory: string;
  fixed: string[];
}) =>
  `[${f.severity.toUpperCase()}] ${f.ecosystem} ${f.package} ${f.version} on ${f.place}: ${f.advisory}${f.fixed.length ? ` (fixed in ${f.fixed.join(", ")})` : ""}`;
const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/** Who gets the mails: the saved addresses, else every administrator. */
async function recipients(db: Db): Promise<string[]> {
  const [w] = await db.admin<{ recipients: string[] }[]>`select recipients from admin.security_watch where id`;
  if (w?.recipients.length) return w.recipients;
  const admins = await db.admin<{ email: string }[]>`
    select email from admin.staff where disabled_at is null and 'admin' = any(roles) order by email`;
  return admins.map((a) => a.email);
}

/** The new high and critical findings, and the critical ones open for a week since their mail: one mail per address. */
async function mailFindings(db: Db, deps: WatchDeps): Promise<number> {
  type Row = {
    id: string;
    severity: string;
    ecosystem: string;
    package: string;
    version: string;
    place: string;
    advisory: string;
    fixed: string[];
  };
  const fresh = await db.admin<Row[]>`
    select id, severity, ecosystem, package, version, place, advisory, fixed from admin.security_findings
     where resolved_at is null and mailed_at is null and severity in ('critical', 'high')
     order by case severity when 'critical' then 0 else 1 end, place, package`;
  const again = await db.admin<Row[]>`
    select id, severity, ecosystem, package, version, place, advisory, fixed from admin.security_findings
     where resolved_at is null and severity = 'critical' and mailed_at is not null and reminded_at is null
       and first_seen_at < now() - interval '7 days'
     order by place, package`;
  if (!fresh.length && !again.length) return 0;
  const parts: string[] = [];
  const shown = (rows: Row[]) => [
    ...rows.slice(0, MAIL_LINES).map(line),
    ...(rows.length > MAIL_LINES ? [`… and ${rows.length - MAIL_LINES} more on the page.`] : []),
  ];
  if (fresh.length) parts.push(`New findings (${fresh.length}):`, ...shown(fresh), "");
  if (again.length) parts.push(`Critical and still open after a week (${again.length}):`, ...shown(again), "");
  parts.push(`All findings and what fixes them: ${deps.page}`);
  const text = parts.join("\n");
  const html = `<pre style="font-family:monospace;white-space:pre-wrap">${escapeHtml(text)}</pre>`;
  const subject = `Security watch: ${fresh.length ? `${fresh.length} new finding${fresh.length === 1 ? "" : "s"}` : ""}${fresh.length && again.length ? ", " : ""}${again.length ? `${again.length} critical still open` : ""}`;
  const to = await recipients(db);
  if (!to.length) throw new Error("nobody to mail: no administrator and no address saved");
  let sent = 0;
  const failed: string[] = [];
  for (const address of to) {
    try {
      await deps.send(address, subject, text, html);
      sent++;
    } catch (err) {
      failed.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (!sent) throw new Error(`the mail could not be sent: ${failed[0]?.slice(0, 200) ?? "no reason"}`);
  await db.admin`update admin.security_findings set mailed_at = now() where id = any(${fresh.map((r) => r.id)}::uuid[])`;
  await db.admin`update admin.security_findings set reminded_at = now() where id = any(${again.map((r) => r.id)}::uuid[])`;
  return fresh.length + again.length;
}

export interface RunResult {
  ran: boolean;
  counts?: { packages: number; advisories: number; open: number; new: number; mailed: number };
}

/**
 * One run: claims the watch's row (a run already going, here or in another process, keeps it), reads, keeps,
 * resolves and mails. A failed read changes no finding; a failed mail keeps the findings and says so.
 */
export async function runWatch(db: Db, deps: WatchDeps, opts: { force?: boolean } = {}): Promise<RunResult> {
  const [claimed] = await db.admin<{ startedAt: Date }[]>`
    update admin.security_watch set started_at = now()
     where id and (started_at is null or finished_at >= started_at or started_at < now() - interval '30 minutes')
       and (${opts.force ?? false}::boolean or finished_at is null
            or finished_at < now() - case when error is null then interval '23 hours' else interval '1 hour' end)
    returning started_at`;
  if (!claimed) return { ran: false };
  try {
    const { list, packages, advisories } = await findings(db, deps.fetch);
    let fresh = 0;
    await db.admin.begin(async (tx) => {
      for (const f of list) {
        const [r] = await tx<{ inserted: boolean }[]>`
          insert into admin.security_findings
            (key, scope, host, app, node_id, version_id, place, ecosystem, package, version, advisory, aliases, severity, summary, fixed, first_seen_at, last_seen_at)
          values (${f.key}, ${f.place.scope}, ${f.place.host}, ${f.place.app}, ${f.place.nodeId}, ${f.place.versionId}, ${f.place.place},
            ${f.ecosystem}, ${f.package}, ${f.version}, ${f.advisory}, ${f.aliases}::text[], ${f.severity}, ${f.summary}, ${f.fixed}::text[], now(), now())
          on conflict (key) do update set place = excluded.place, aliases = excluded.aliases, severity = excluded.severity,
            summary = excluded.summary, fixed = excluded.fixed, last_seen_at = now(),
            -- Found again after it was resolved: it counts as new, and is mailed again.
            first_seen_at = case when admin.security_findings.resolved_at is null then admin.security_findings.first_seen_at else now() end,
            mailed_at = case when admin.security_findings.resolved_at is null then admin.security_findings.mailed_at end,
            reminded_at = case when admin.security_findings.resolved_at is null then admin.security_findings.reminded_at end,
            resolved_at = null
          returning (xmax = 0) as inserted`;
        if (r?.inserted) fresh++;
      }
      // What this run no longer found is resolved (the package was updated, or the place is gone). The run's
      // start is compared in the database, to the microsecond: a JS Date would round it to the millisecond.
      await tx`update admin.security_findings set resolved_at = now() where resolved_at is null
        and last_seen_at < (select started_at from admin.security_watch where id)`;
    });
    const [open] = await db.admin<
      { n: number }[]
    >`select count(*)::int as n from admin.security_findings where resolved_at is null`;
    let mailed = 0;
    let mailError: string | null = null;
    try {
      mailed = await mailFindings(db, deps);
    } catch (err) {
      mailError = err instanceof Error ? err.message : String(err);
    }
    // Organisations' own images: their findings to the portal, for their administrators (the portal's ADR 0528).
    const organisations = await handOrgFindings(db).catch(() => 0);
    const counts = { packages, advisories, open: open?.n ?? 0, new: fresh, mailed, organisations };
    await db.admin`update admin.security_watch set finished_at = now(), error = ${mailError}, counts = ${JSON.stringify(counts)}::text::jsonb where id`;
    return { ran: true, counts };
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    await db.admin`update admin.security_watch set finished_at = now(), error = ${message} where id`;
    throw err;
  }
}

/** The real outside world: OSV, nodejs.org and the console's own mail. */
export const watchDeps = (db: Db, config: Config): WatchDeps => ({
  fetch: (url, init) => fetch(url, init),
  send: async (to, subject, text, html) => {
    await sendAsConsole(db.core, config.mailKey, { to, subject, text, html });
  },
  page: `${config.origin}/security`,
});

/** Looks every hour whether a run is due (a day after the last, an hour after a failed one). Returns its stop. */
export function startSecurityWatch(
  db: Db,
  deps: WatchDeps,
  log: FastifyBaseLogger,
  everyMs = 3_600_000,
  firstMs = 120_000,
) {
  let running: Promise<unknown> | null = null;
  const tick = () => {
    running ??= runWatch(db, deps)
      .then((r) => r.ran && log.info({ counts: r.counts }, "security watch ran"))
      .catch((err: unknown) =>
        log.warn({ err: err instanceof Error ? err.message : String(err) }, "security watch failed"),
      )
      .finally(() => (running = null));
  };
  const first = setTimeout(tick, firstMs);
  first.unref();
  const every = setInterval(tick, everyMs);
  every.unref();
  return async () => {
    clearTimeout(first);
    clearInterval(every);
    await running;
  };
}

const SaveWatch = z.object({ recipients: z.array(z.email().max(254)).max(20) }).strict();

export function securityRoutes(app: FastifyInstance, db: Db, config: Config, deps: WatchDeps = watchDeps(db, config)) {
  const auth = new Auth(db.admin, config);
  const view = async () => {
    const [w] = await db.admin<
      { recipients: string[]; startedAt: Date | null; finishedAt: Date | null; error: string | null; counts: unknown }[]
    >`select recipients, started_at, finished_at, error, counts from admin.security_watch where id`;
    const admins = await db.admin<{ email: string }[]>`
      select email from admin.staff where disabled_at is null and 'admin' = any(roles) order by email`;
    const rows = await db.admin<
      {
        id: string;
        scope: string;
        place: string;
        ecosystem: string;
        package: string;
        version: string;
        advisory: string;
        aliases: string[];
        severity: Severity;
        summary: string | null;
        fixed: string[];
        firstSeenAt: Date;
        lastSeenAt: Date;
        resolvedAt: Date | null;
        mailedAt: Date | null;
      }[]
    >`
      select id, scope, place, ecosystem, package, version, advisory, aliases, severity, summary, fixed,
             first_seen_at, last_seen_at, resolved_at, mailed_at
        from admin.security_findings
       where resolved_at is null or resolved_at > now() - interval '30 days'
       order by resolved_at is not null, case severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end,
                place, package
       limit 2000`;
    const iso = (d: Date | null) => (d ? d.toISOString() : null);
    return {
      watch: {
        recipients: w?.recipients ?? [],
        admins: admins.map((a) => a.email),
        startedAt: iso(w?.startedAt ?? null),
        finishedAt: iso(w?.finishedAt ?? null),
        error: w?.error ?? null,
        counts: w?.counts ?? null,
        // Only a production console checks by itself (as the price sync); "Check now" works everywhere.
        automatic: config.production,
      },
      findings: rows.map((r) => ({
        ...r,
        firstSeenAt: r.firstSeenAt.toISOString(),
        lastSeenAt: r.lastSeenAt.toISOString(),
        resolvedAt: iso(r.resolvedAt),
        mailedAt: iso(r.mailedAt),
      })),
      severities: Object.keys(RANK),
    };
  };

  app.get("/api/security", { preHandler: guard("security") }, view);

  app.put("/api/security/settings", { preHandler: guard("security", "write") }, async (req) => {
    const body = SaveWatch.parse(req.body ?? {});
    const recipients = [...new Set(body.recipients.map((r) => r.trim().toLowerCase()))];
    await db.admin`update admin.security_watch set recipients = ${recipients}::text[], updated_by = ${req.staff?.id ?? null}, updated_at = now() where id`;
    await auth.audit(req.staff?.id ?? null, "security.recipients", { count: recipients.length }, req.ip);
    return view();
  });

  app.post("/api/security/run", { preHandler: guard("security", "write") }, async (req) => {
    let result: RunResult;
    try {
      result = await runWatch(db, deps, { force: true });
    } catch (err) {
      throw new AuthError(
        502,
        "security_watch_failed",
        (err instanceof Error ? err.message : String(err)).slice(0, 200),
      );
    }
    if (!result.ran)
      throw new AuthError(409, "security_watch_running", "a check is running: its result shows here when it is done");
    await auth.audit(req.staff?.id ?? null, "security.checked", { counts: result.counts }, req.ip);
    return view();
  });
}
