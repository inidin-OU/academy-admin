import type { Sql } from "./db.js";
import { PROBE_STALE_SECONDS, RTC_SETTING } from "./live-rtc.js";

/**
 * What the live servers bring to the attention page (the console's ADR 0010): a relay node that is switched on and has
 * not reported for two minutes, and an RTC target in use (active or draining) whose last probe failed or that the
 * portal has not probed for five minutes, once the targets are the console's.
 */
export async function liveAttention(
  sql: Sql,
): Promise<{ kind: string; organisation: null; count: number; title: string; since?: string; detail?: string }[]> {
  const nodes = await sql<{ name: string; lastSeenAt: Date }[]>`
    select name, last_seen_at from relay_nodes where enabled and last_seen_at < now() - interval '2 minutes' order by name`;
  const [set] = await sql<{ n: number }[]>`select count(*)::int as n from platform_settings where key = ${RTC_SETTING}`;
  const targets = set?.n
    ? await sql<{ name: string; probedAt: Date | null; probeOk: boolean | null; probeError: string | null }[]>`
        select name, probed_at, probe_ok, probe_error from platform.rtc_targets
        where state <> 'off' and (probed_at is null or probed_at < now() - make_interval(secs => ${PROBE_STALE_SECONDS}) or not probe_ok)
        order by name`
    : [];
  return [
    ...nodes.map((n) => ({
      kind: "relay_node_silent",
      organisation: null,
      count: 1,
      title: n.name,
      since: n.lastSeenAt.toISOString(),
    })),
    ...targets.map((x) => ({
      kind: x.probeOk === false && x.probedAt ? "rtc_target_failed" : "rtc_target_unwatched",
      organisation: null,
      count: 1,
      title: x.name,
      ...(x.probedAt ? { since: x.probedAt.toISOString() } : {}),
      ...(x.probeError ? { detail: x.probeError } : {}),
    })),
  ];
}
