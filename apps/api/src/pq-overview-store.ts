/**
 * The post-quantum overview's data (ADR 0035): the handshake tables (the console's own and the portal's
 * ops_tls_handshakes), the hourly checks, the RTC targets and the servers' SSH, read into the overview's rows.
 */
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import type { HandshakeRecord } from "./pq-tls.js";
import { isOwn, ownHosts } from "./pq-overview-register.js";
import {
  externalRows,
  incomingRows,
  internalRows,
  pairsOf,
  staticRows,
  summaryOf,
  type CheckRow,
  type HandshakeRow,
  type RtcTarget,
  type SshFact,
} from "./pq-overview-rows.js";
import { missingTableIgnored } from "./ignored.js";

/** The console's component name in the handshake tables. */
export const COMPONENT = "console";

/** Adds handshakes to admin.tls_handshakes and deletes those not seen for 30 days. */
export async function flushHandshakes(admin: Sql, records: HandshakeRecord[], component = COMPONENT): Promise<void> {
  for (const r of records)
    await admin`insert into admin.tls_handshakes (component, host, tls_group, first_seen, last_seen, handshakes)
      values (${component}, ${r.host.slice(0, 255)}, ${r.group.slice(0, 64)}, ${r.firstSeen}, ${r.lastSeen}, ${r.count})
      on conflict (component, host, tls_group) do update set handshakes = admin.tls_handshakes.handshakes + excluded.handshakes,
        first_seen = least(admin.tls_handshakes.first_seen, excluded.first_seen),
        last_seen = greatest(admin.tls_handshakes.last_seen, excluded.last_seen)`;
  await admin`delete from admin.tls_handshakes where last_seen < now() - interval '30 days'`;
}

/** The portal's handshakes (its ops_tls_handshakes), or null where the portal doesn't keep them yet. */
export async function portalHandshakes(core: Sql): Promise<HandshakeRow[] | null> {
  const [has] = await core<{ ok: boolean }[]>`select to_regclass('ops_tls_handshakes') is not null as ok`;
  if (!has?.ok) return null;
  return core<HandshakeRow[]>`
    select component, host, tls_group, first_seen, last_seen, handshakes::float8 as handshakes from ops_tls_handshakes`;
}

/** The console's own handshakes. */
export const ownHandshakes = (admin: Sql) =>
  admin<HandshakeRow[]>`
    select component, host, tls_group, first_seen, last_seen, handshakes::float8 as handshakes from admin.tls_handshakes`;

/** The RTC targets in use (not switched off); none where the portal has no such table. */
async function rtcInUse(db: Db): Promise<RtcTarget[]> {
  return db.core<
    RtcTarget[]
  >`select kind, name from platform.rtc_targets where state <> 'off' order by kind, name`.catch(
    missingTableIgnored("pq.rtc-targets", "RTC targets that can't be read show none", []),
  );
}

/** Each server's SSH as its probe last said it. */
async function sshFacts(db: Db): Promise<SshFact[]> {
  const rows = await db.admin<{ sampledAt: Date; host: string | null; ssh: boolean | null }[]>`
    select sampled_at, data->>'host' as host, (data->>'sshKexMlkem')::boolean as ssh
    from admin.server_samples order by address`;
  return rows.map((r) => ({ host: r.host ?? "?", sshKexMlkem: r.ssh, sampledAt: r.sampledAt }));
}

/** The whole overview: the rows of all three sections, their counts, and whether the portal records its handshakes. */
export async function pqOverview(db: Db, config: Config) {
  const portal = await portalHandshakes(db.core);
  const handshakes: HandshakeRow[] = [...(await ownHandshakes(db.admin)), ...(portal ?? [])];
  const checks = await db.admin<CheckRow[]>`
    select target, kind, pq, tls_group, error, checked_at from admin.tls_checks order by target`;
  const own = ownHosts(config);
  const pairs = pairsOf(handshakes);
  const rows = [
    ...internalRows(pairs.filter((p) => isOwn(p.host, own))),
    ...externalRows(
      pairs.filter((p) => !isOwn(p.host, own)),
      checks,
    ),
    ...incomingRows(checks),
    ...staticRows(await rtcInUse(db), await sshFacts(db)),
  ];
  const checkedAt = checks.reduce<Date | null>((a, c) => (!a || c.checkedAt > a ? c.checkedAt : a), null);
  return {
    // portal_outdated: the portal doesn't keep ops_tls_handshakes yet, so its components' handshakes are missing.
    portal: portal === null ? ("portal_outdated" as const) : ("ok" as const),
    checkedAt: checkedAt?.toISOString() ?? null,
    summary: summaryOf(rows),
    rows,
  };
}
