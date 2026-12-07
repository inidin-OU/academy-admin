import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { TransactionSql } from "postgres";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { sealSecret } from "./org-audit.js";

/*
 * The RTC targets the portal's live sessions use (the console's ADR 0010, part 2):
 * LiveKit media servers (one server, or a cluster behind one address), our own TURN server, and fixed TURN entries
 * (ICE). They are set here and the portal only talks to them, so a media server can be taken out, moved to a server of
 * its own or to a cluster without a deploy. The portal pins each live session to the LiveKit target its first media
 * token used; a new one goes to an active target, the one with the fewest rooms at its last probe. Draining keeps the
 * pinned sessions and takes no new one; off is not used at all.
 *
 * Secrets (LiveKit's API secret, the TURN server's static-auth-secret, an ICE entry's credential) are sealed with the
 * console's key, which the portal holds to open them, and never shown again. The portal probes each target every minute
 * and writes what it saw (the probe_* columns); this page shows it. platform_settings 'rtcTargets' says the targets are
 * the console's: the portal then uses only these rows and no longer its environment (set with the first change here,
 * or by the import of the portal's settings).
 */

export const RTC_KINDS = ["livekit", "turn", "ice"] as const;
export const RTC_STATES = ["active", "draining", "off"] as const;
export const RTC_DEPLOYMENTS = ["standalone", "cluster"] as const;
/** The setting that hands the targets to the console (the portal reads only these rows once it is there). */
export const RTC_SETTING = "rtcTargets";
/** A probe older than this (the portal probes every minute) marks a target as not watched. */
export const PROBE_STALE_SECONDS = 300;

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** Where browsers connect to LiveKit: wss:// (ws:// only for a test server), a host and port, no path. */
const LIVEKIT_URL = /^wss?:\/\/[^/?#\s]+$/;
const API_URL = /^https?:\/\/[^/?#\s]+$/;
/** TURN addresses as browsers take them (the portal leaves STUN out: ADR 0334 of the portal, LR3). */
const TURN_URL = /^turns?:[^\s/?#]+(\?transport=(udp|tcp))?$/;

const base = {
  name: z.string().regex(NAME).describe("Lower case letters, digits and dashes, unique (e.g. rtc-par-1)"),
  state: z
    .enum(RTC_STATES)
    .describe("active: takes new sessions; draining: keeps its sessions, no new one; off: unused"),
  region: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/)
    .nullable()
    .optional(),
  note: z.string().max(500).optional(),
};
const turnUrls = z.array(z.string().regex(TURN_URL)).min(1).max(8);
export const SaveTarget = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("livekit"),
    ...base,
    url: z.string().regex(LIVEKIT_URL).describe("Where browsers connect: wss://rtc.example.com"),
    apiUrl: z.string().regex(API_URL).nullable().optional().describe("Its server API when not at the same host"),
    apiKey: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,200}$/)
      .describe("The API key's name (the tokens' issuer)"),
    secret: z.string().min(32).max(1000).optional().describe("The API secret; left out keeps the one saved"),
    deployment: z.enum(RTC_DEPLOYMENTS),
  }),
  z.object({
    kind: z.literal("turn"),
    ...base,
    urls: turnUrls,
    secret: z.string().min(32).max(1000).optional().describe("coturn's static-auth-secret; left out keeps it"),
  }),
  z.object({
    kind: z.literal("ice"),
    ...base,
    urls: turnUrls,
    username: z.string().min(1).max(200).nullable().optional(),
    secret: z.string().min(1).max(1000).optional().describe("The entry's credential; left out keeps it"),
  }),
]);
type Save = z.infer<typeof SaveTarget>;

interface Row {
  id: string;
  kind: (typeof RTC_KINDS)[number];
  name: string;
  urls: string[];
  apiUrl: string | null;
  apiKey: string | null;
  username: string | null;
  hasSecret: boolean;
  deployment: (typeof RTC_DEPLOYMENTS)[number];
  state: (typeof RTC_STATES)[number];
  region: string | null;
  note: string;
  createdAt: Date;
  updatedAt: Date;
  probedAt: Date | null;
  probeOk: boolean | null;
  probeMs: number | null;
  probeError: string | null;
  probeRooms: number | null;
  probeParticipants: number | null;
  probeAge: number | null;
}

export interface RtcTargetView {
  id: string;
  kind: Row["kind"];
  name: string;
  urls: string[];
  apiUrl: string | null;
  apiKey: string | null;
  username: string | null;
  hasSecret: boolean;
  deployment: Row["deployment"];
  state: Row["state"];
  region: string | null;
  note: string;
  updatedAt: string;
  /** The portal's last probe; watched: whether it is younger than PROBE_STALE_SECONDS. */
  probe: {
    at: string;
    ok: boolean;
    ms: number | null;
    error: string | null;
    rooms: number | null;
    participants: number | null;
    watched: boolean;
  } | null;
}

const view = (r: Row): RtcTargetView => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  urls: r.urls,
  apiUrl: r.apiUrl,
  apiKey: r.apiKey,
  username: r.username,
  hasSecret: r.hasSecret,
  deployment: r.deployment,
  state: r.state,
  region: r.region,
  note: r.note,
  updatedAt: r.updatedAt.toISOString(),
  probe: r.probedAt
    ? {
        at: r.probedAt.toISOString(),
        ok: Boolean(r.probeOk),
        ms: r.probeMs,
        error: r.probeError,
        rooms: r.probeRooms,
        participants: r.probeParticipants,
        watched: (r.probeAge ?? Infinity) <= PROBE_STALE_SECONDS,
      }
    : null,
});

export async function rtcTargets(sql: Sql): Promise<{ configured: boolean; targets: RtcTargetView[] }> {
  const rows = await sql<Row[]>`
    select id, kind, name, urls, api_url, api_key, username, secret is not null as has_secret, deployment, state, region, note,
      created_at, updated_at, probed_at, probe_ok, probe_ms, probe_error, probe_rooms, probe_participants,
      extract(epoch from (now() - probed_at))::float8 as probe_age
    from platform.rtc_targets order by array_position(array['livekit', 'turn', 'ice'], kind), name`;
  const [set] = await sql<{ n: number }[]>`select count(*)::int as n from platform_settings where key = ${RTC_SETTING}`;
  return { configured: (set?.n ?? 0) > 0, targets: rows.map(view) };
}

/** Hands the targets to the console, once: from then on the portal uses only its rows. */
export async function markRtcConfigured(sql: Sql | TransactionSql<{}>, by: string): Promise<void> {
  await sql`
    insert into platform_settings (key, value, updated_by)
    values (${RTC_SETTING}, ${sql.json({ since: new Date().toISOString(), by })}, null) on conflict (key) do nothing`;
}

/** The row's columns from a save; the secret only when one was given (sealed). */
function columns(body: Save, seal: (s: string) => Buffer) {
  return {
    kind: body.kind,
    name: body.name,
    urls: body.kind === "livekit" ? [body.url] : body.urls,
    api_url: body.kind === "livekit" ? (body.apiUrl ?? null) : null,
    api_key: body.kind === "livekit" ? body.apiKey : null,
    username: body.kind === "ice" ? (body.username ?? null) : null,
    deployment: body.kind === "livekit" ? body.deployment : "standalone",
    state: body.state,
    region: body.region ?? null,
    note: body.note ?? "",
    ...(body.secret ? { secret: seal(body.secret) } : {}),
  };
}

/** What a change says in the console's log: never a secret. */
const logged = (body: Save) => ({
  kind: body.kind,
  name: body.name,
  state: body.state,
  urls: body.kind === "livekit" ? [body.url] : body.urls,
  newSecret: Boolean(body.secret),
});

/** The portal's variables for its media and TURN servers (its config.ts), the fallback until the console has them. */
export const RTC_VARIABLES = [
  "LIVEKIT_URL",
  "LIVEKIT_API_URL",
  "LIVEKIT_API_KEY",
  "LIVEKIT_API_SECRET",
  "TURN_URLS",
  "TURN_SECRET",
  "ICE_SERVERS",
] as const;

/** The targets the portal's environment describes, as the console would save them (named env-…). */
export function rtcTargetsOf(env: Readonly<Record<string, string>>): Save[] {
  const out: Save[] = [];
  if (env.LIVEKIT_URL) {
    const url = env.LIVEKIT_URL.replace(/\/$/, "");
    const apiUrl = env.LIVEKIT_API_URL?.replace(/\/$/, "") || null;
    out.push(
      SaveTarget.parse({
        kind: "livekit",
        name: "env-livekit",
        state: "active",
        url,
        apiUrl,
        apiKey: env.LIVEKIT_API_KEY,
        secret: env.LIVEKIT_API_SECRET,
        deployment: "standalone",
      }),
    );
  }
  if (env.TURN_URLS && env.TURN_SECRET) {
    const urls = env.TURN_URLS.split(",")
      .map((u) => u.trim())
      .filter(Boolean);
    out.push(SaveTarget.parse({ kind: "turn", name: "env-turn", state: "active", urls, secret: env.TURN_SECRET }));
  }
  const ice = z
    .array(
      z.object({
        urls: z.union([z.string(), z.array(z.string())]),
        username: z.string().optional(),
        credential: z.string().optional(),
      }),
    )
    .parse(JSON.parse(env.ICE_SERVERS || "[]"));
  ice.forEach((e, i) => {
    // STUN entries are left out, as the portal leaves them out (its ADR 0334, LR3).
    const urls = [e.urls].flat().filter((u) => /^turns?:/.test(u));
    if (urls.length)
      out.push(
        SaveTarget.parse({
          kind: "ice",
          name: `env-ice-${i + 1}`,
          state: "active",
          urls,
          username: e.username ?? null,
          ...(e.credential ? { secret: e.credential } : {}),
        }),
      );
  });
  return out;
}

/**
 * The portal's media and TURN servers from its settings into the console's targets, once: only while the
 * targets aren't the console's yet (no 'rtcTargets' setting); the rows and the setting in one transaction, a target of
 * the same name left as it is. False: the console had them already.
 */
export async function importRtcTargets(
  sql: Sql,
  env: Readonly<Record<string, string>>,
  seal: ((plain: string) => Buffer) | undefined,
): Promise<boolean> {
  const [set] = await sql<{ n: number }[]>`select count(*)::int as n from platform_settings where key = ${RTC_SETTING}`;
  if (set?.n) return false;
  const targets = rtcTargetsOf(env);
  const sealWith = (plain: string) => {
    if (!seal) throw new Error("the console has no key to seal the secrets (CONSOLE_KMS_KEY)");
    return seal(plain);
  };
  await sql.begin(async (tx) => {
    for (const t of targets)
      await tx`insert into platform.rtc_targets ${tx(columns(t, sealWith))} on conflict (name) do nothing`;
    await markRtcConfigured(tx, "import");
  });
  return true;
}

/** The RTC import's name in the report of `--portal-settings`. */
export const RTC_IMPORT = "the media and TURN servers (Live → RTC targets)";

/** The RTC part of the import of the portal's settings (settings-import-cli.ts), reported with the rest. */
export async function importRtcInto(
  result: { imported: string[]; kept: string[]; failed: { name: string; error: string }[] },
  sql: Sql,
  env: Readonly<Record<string, string>>,
  seal: ((plain: string) => Buffer) | undefined,
): Promise<void> {
  if (!RTC_VARIABLES.some((v) => env[v])) return;
  try {
    ((await importRtcTargets(sql, env, seal)) ? result.imported : result.kept).push(RTC_IMPORT);
  } catch (err) {
    result.failed.push({ name: RTC_IMPORT, error: err instanceof Error ? err.message : String(err) });
  }
}

const Id = z.object({ id: z.uuid() });
export const TargetState = z.object({ state: base.state });

export function liveRtcRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("liveServers", "read") };
  const write = { preHandler: guard("liveServers", "write") };
  const seal = (plain: string) => {
    if (!config.consoleKey)
      throw new AuthError(409, "no_console_key", "the console can't seal the secret (CONSOLE_KMS_KEY)");
    return sealSecret(config.consoleKey, plain);
  };
  const one = async (id: string) => (await rtcTargets(sql)).targets.find((t) => t.id === id) ?? null;
  const taken = (err: unknown) => {
    if ((err as { code?: string }).code === "23505") throw new AuthError(409, "name_taken", "a target has this name");
    throw err;
  };

  app.get("/api/live/rtc-targets", read, async () => ({
    ...(await rtcTargets(sql)),
    canSeal: Boolean(config.consoleKey),
    probeStaleSeconds: PROBE_STALE_SECONDS,
  }));

  app.post("/api/live/rtc-targets", write, async (req, reply) => {
    const body = SaveTarget.parse(req.body);
    if (!body.secret && body.kind !== "ice")
      throw new AuthError(400, "secret_required", "a LiveKit or TURN target needs its secret");
    const c = columns(body, seal);
    const [{ id } = { id: "" }] = await sql<
      { id: string }[]
    >`insert into platform.rtc_targets ${sql(c)} returning id`.catch(taken);
    await markRtcConfigured(sql, "console");
    await auth.audit(req.staff?.id ?? null, "rtc_target_created", { id, ...logged(body) }, req.ip);
    reply.code(201);
    return { target: await one(id) };
  });

  app.put<{ Params: { id: string } }>("/api/live/rtc-targets/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    const body = SaveTarget.parse(req.body);
    const [old] = await sql<{ kind: string }[]>`select kind from platform.rtc_targets where id = ${id}`;
    if (!old) throw new AuthError(404, "not_found", "no such RTC target");
    if (old.kind !== body.kind) throw new AuthError(400, "kind_fixed", "a target's kind stays as it was made");
    const c = columns(body, seal);
    await sql`update platform.rtc_targets set ${sql(c)}, updated_at = now() where id = ${id}`.catch(taken);
    await markRtcConfigured(sql, "console");
    await auth.audit(req.staff?.id ?? null, "rtc_target_changed", { id, ...logged(body) }, req.ip);
    return { target: await one(id) };
  });

  // Its state alone: active, draining (keeps its sessions, takes no new one) or off.
  app.put<{ Params: { id: string } }>("/api/live/rtc-targets/:id/state", write, async (req) => {
    const { id } = Id.parse(req.params);
    const { state } = TargetState.parse(req.body);
    const [row] = await sql<{ name: string }[]>`
      update platform.rtc_targets set state = ${state}, updated_at = now() where id = ${id} returning name`;
    if (!row) throw new AuthError(404, "not_found", "no such RTC target");
    await markRtcConfigured(sql, "console");
    await auth.audit(req.staff?.id ?? null, "rtc_target_state", { id, name: row.name, state }, req.ip);
    return { target: await one(id) };
  });

  // Only a target that is off: sessions pinned to it get another target at their next media token.
  app.delete<{ Params: { id: string } }>("/api/live/rtc-targets/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    const [row] = await sql<
      { name: string; state: string }[]
    >`select name, state from platform.rtc_targets where id = ${id}`;
    if (!row) throw new AuthError(404, "not_found", "no such RTC target");
    if (row.state !== "off") throw new AuthError(409, "not_off", "switch the target off first");
    await sql`delete from platform.rtc_targets where id = ${id}`;
    await markRtcConfigured(sql, "console");
    await auth.audit(req.staff?.id ?? null, "rtc_target_removed", { id, name: row.name }, req.ip);
    return { ok: true };
  });
}
