/**
 * The post-quantum overview's jobs (ADR 0035): every five minutes the console's own handshakes go into
 * admin.tls_handshakes; every hour each endpoint of the register is tried, first with the hybrid alone, then with
 * the third-party groups, and the answer goes into admin.tls_checks. A check is one TLS handshake: no request, no
 * data, no credentials; the certificate isn't judged (the fleet export watches certificates).
 */
import tls from "node:tls";
import { isIP } from "node:net";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { asCheck, negotiatedGroup, ownPeerTls, takeHandshakes, thirdPartyTls } from "./pq-tls.js";
import { flushHandshakes, ownHandshakes, portalHandshakes } from "./pq-overview-store.js";
import { checkTargets, hostOf, isOwn, ownHosts, type CheckTarget } from "./pq-overview-register.js";
import { missingTableIgnored } from "./ignored.js";

/** How long one handshake may take. */
const TIMEOUT_MS = 5000;
const FLUSH_MS = 5 * 60_000;
const CHECK_MS = 60 * 60_000;
/** The first check after a start: soon, but not in the same minute as the migrations and the probes. */
const FIRST_CHECK_MS = 2 * 60_000;

/** One check's answer: the hybrid worked (pq), the peer chose a classic group, or no answer (error). */
export interface CheckResult {
  pq: boolean | null;
  group: string | null;
  error: string | null;
}

/** One handshake, with the hybrid alone or with the third-party groups: the group agreed on, or the error's code. */
function handshake(
  t: Pick<CheckTarget, "host" | "port">,
  hybridOnly: boolean,
): Promise<{ group: string | null; error: string | null }> {
  return new Promise((resolve) => {
    // The certificate isn't judged here: a check asks only which group the peer agrees on.
    const base = { host: t.host, port: t.port, ...(isIP(t.host) ? {} : { servername: t.host }), timeout: TIMEOUT_MS };
    const options = hybridOnly
      ? ownPeerTls({ ...base, rejectUnauthorized: false })
      : thirdPartyTls({ ...base, rejectUnauthorized: false });
    const socket = asCheck(tls.connect(options));
    let done = false;
    const finish = (group: string | null, error: string | null) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve({ group, error });
    };
    socket.once("secureConnect", () => finish(negotiatedGroup(socket) ?? null, null));
    socket.once("timeout", () => finish(null, "timeout"));
    socket.once("error", (err: NodeJS.ErrnoException) => finish(null, (err.code ?? err.message).slice(0, 120)));
  });
}

/** Tries a peer: the hybrid alone first; refused, the third-party groups, and the group the peer chose. */
export async function checkEndpoint(t: Pick<CheckTarget, "host" | "port">): Promise<CheckResult> {
  const hybrid = await handshake(t, true);
  if (hybrid.group) return { pq: true, group: hybrid.group, error: null };
  const classic = await handshake(t, false);
  if (classic.group) return { pq: false, group: classic.group, error: null };
  return { pq: null, group: null, error: classic.error ?? hybrid.error ?? "no answer" };
}

/** The OVHcloud KMS endpoint the platform's content credentials use, if any (a portal without the table: none). */
async function kmsEndpoint(core: Sql): Promise<string[]> {
  const rows = await core<{ okmsEndpoint: string | null }[]>`
    select okms_endpoint from platform_content_credentials_settings`.catch(
    missingTableIgnored("pq.kms-endpoint", "a KMS endpoint that can't be read isn't checked", []),
  );
  return rows.map((r) => hostOf(r.okmsEndpoint)).filter((h): h is string => h !== null);
}

/** One hourly round: every target tried, one after the other, and targets gone for 7 days deleted. */
export async function runChecks(
  db: Db,
  config: Config,
  check: (t: CheckTarget) => Promise<CheckResult> = checkEndpoint,
): Promise<number> {
  const own = ownHosts(config);
  const seen = [
    ...(await ownHandshakes(db.admin)),
    ...((await portalHandshakes(db.core).catch(
      missingTableIgnored("pq.portal-handshakes", "the portal's handshakes that can't be read aren't checked", null),
    )) ?? []),
  ]
    .map((r) => r.host)
    .filter((h) => !isOwn(h, own));
  const targets = checkTargets(config, seen, await kmsEndpoint(db.core));
  for (const t of targets) {
    const r = await check(t);
    await db.admin`insert into admin.tls_checks (target, kind, pq, tls_group, error, checked_at)
      values (${t.target}, ${t.kind}, ${r.pq}, ${r.group}, ${r.error}, now())
      on conflict (target) do update set kind = excluded.kind, pq = excluded.pq, tls_group = excluded.tls_group,
        error = excluded.error, checked_at = excluded.checked_at`;
  }
  await db.admin`delete from admin.tls_checks where checked_at < now() - interval '7 days'`;
  return targets.length;
}

/** Starts both jobs; the stop writes the last handshakes away. */
export function startPqOverview(
  db: Db,
  config: Config,
  log: { warn(obj: unknown, msg?: string): void },
): () => Promise<void> {
  const flush = () =>
    flushHandshakes(db.admin, takeHandshakes()).catch((err: unknown) =>
      log.warn({ err }, "the TLS handshakes couldn't be written"),
    );
  const round = () =>
    void runChecks(db, config).catch((err: unknown) => log.warn({ err }, "the post-quantum check failed"));
  const timers = [
    setInterval(() => void flush(), FLUSH_MS),
    setInterval(round, CHECK_MS),
    setTimeout(round, FIRST_CHECK_MS),
  ];
  for (const t of timers) t.unref();
  return async () => {
    for (const t of timers) clearTimeout(t);
    await flush();
  };
}
