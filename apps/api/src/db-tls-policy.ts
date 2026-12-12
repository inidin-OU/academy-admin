// How the console's database connections must be secured: sslmode=verify-full past this machine (portal ADR 0615).
import { onThisMachine } from "./dev-keys.js";

/**
 * The database server is a machine of its own; what crosses the network to it must be TLS whose certificate is
 * checked against the host connected to: `sslmode=verify-full` (`require` checks no certificate, so whoever sits on
 * the path reads along). Only a connection that stays on this machine may go without: the loopback or a Unix socket
 * (dev-keys.ts's rule), or a container's service name on the same Docker host (one label, no dot). The same rule as
 * the portal's src/db/tls-policy.ts.
 *
 * A CA file of the server's own (DATABASE_SSL_CA_FILE) makes the client check the certificate whatever the URL says
 * (db.ts caTls); the URL still has to say verify-full, because the update's pg_dump reads the sslmode from it.
 */

const POSTGRES = ["postgres:", "postgresql:"];

/** Every host a URL names (a PostgreSQL URL may name several: "postgres://u@h1:5432,h2:5433/db"). */
function hosts(url: string): string[] {
  const m = /^[a-z]+:\/\/(?:[^@/?#]*@)?([^/?#]*)/i.exec(url);
  if (!m) return [];
  return m[1]!.split(",").map((h) => h.replace(/:\d+$/, "").replace(/^\[(.*)\]$/, "$1"));
}

/** A container's service name on the same Docker host: one label, no dot, no IPv6 colon. */
const serviceName = (host: string) => /^[a-z][a-z0-9_-]*$/i.test(host) && host.toLowerCase() !== "localhost";

/** True when every host of the URL is this machine: a socket (no host), the loopback, or a Docker service. */
function local(url: string): boolean {
  const all = hosts(url);
  return (
    all.length > 0 &&
    all.every(
      (h) => h === "" || serviceName(h) || onThisMachine(`postgres://${h.includes(":") ? `[${h}]` : h}/`, POSTGRES),
    )
  );
}

/** The URL's sslmode (the last one, as libpq reads it), or undefined. */
function sslmode(url: string): string | undefined {
  const query = url.split("?")[1];
  return query ? (new URLSearchParams(query).getAll("sslmode").pop() ?? undefined) : undefined;
}

/** Why a PostgreSQL URL may not be used, or undefined when it may: past this machine only with sslmode=verify-full. */
export function databaseTlsProblem(name: string, url: string): string | undefined {
  if (!POSTGRES.some((p) => url.toLowerCase().startsWith(`${p}//`))) return `${name} is no postgres:// URL`;
  if (local(url) || sslmode(url) === "verify-full") return undefined;
  const mode = sslmode(url);
  return (
    `${name}: the database server ${hosts(url).join(",")} is another machine, so the URL needs ?sslmode=verify-full ` +
    `(it says ${mode ? `sslmode=${mode}` : "no sslmode"}): TLS whose certificate is checked, with ` +
    `DATABASE_SSL_CA_FILE for a CA of its own`
  );
}

/** Stops the start on a database URL that would cross the network unchecked. */
export function checkDatabaseTls(e: { DATABASE_URL: string; CORE_DATABASE_URL?: string | undefined }): void {
  const core = e.CORE_DATABASE_URL;
  const problem =
    databaseTlsProblem("DATABASE_URL", e.DATABASE_URL) ??
    (core ? databaseTlsProblem("CORE_DATABASE_URL", core) : undefined);
  if (problem) throw new Error(problem);
}

/** The value of a setting in an env file's text (the last one, quotes taken off), or "". */
function setting(text: string, key: string): string {
  const all = [...text.matchAll(new RegExp(`^${key}=(.*)$`, "gm"))];
  return (all.at(-1)?.[1] ?? "").trim().replace(/^["']|["']$/g, "");
}

/** The URL with sslmode=verify-full in place of every sslmode it had, or added. */
export function withVerifyFull(url: string): string {
  if (/[?&]sslmode=/.test(url))
    return url.replace(/([?&])sslmode=[^&#]*/g, (_m, sep: string) => `${sep}sslmode=verify-full`);
  return `${url}${url.includes("?") ? "&" : "?"}sslmode=verify-full`;
}

/**
 * The update's fix of the settings file (db-tls-cli.ts): a database URL with a weaker sslmode beside the server's
 * CA gets sslmode=verify-full (the client already checked the certificate against that CA); any other is named.
 */
export function fixDatabaseTls(
  text: string,
  fileExists: (path: string) => boolean,
): { text: string; changed: string[]; problem?: string } {
  const ca = setting(text, "DATABASE_SSL_CA_FILE");
  const changed: string[] = [];
  for (const key of ["DATABASE_URL", "CORE_DATABASE_URL"]) {
    const url = setting(text, key);
    const problem = url ? databaseTlsProblem(key, url) : undefined;
    if (!problem) continue;
    const fixed = withVerifyFull(url);
    if (!ca || !fileExists(ca) || databaseTlsProblem(key, fixed)) return { text, changed, problem };
    text = text.replace(new RegExp(`^${key}=.*$`, "gm"), () => `${key}=${fixed}`);
    changed.push(`${key}: sslmode=verify-full now (the database server's CA ${ca} checks its certificate)`);
  }
  return { text, changed };
}
