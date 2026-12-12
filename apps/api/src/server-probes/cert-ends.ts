/**
 * The certificates' ends in the server status (ADR 0031, post-quantum stage 2). Every certificate rotates by itself
 * now (lab CA and door, dispatch, host probe, the console's probe client certificate); a rotation that stalls shows
 * here before anything stops: each server's probe writes academy_cert_not_after_seconds{cert=…} into its facts
 * (deploy/host-probe/probe-cert.sh), the console reads its own client certificate, and a server whose update helper
 * hasn't fetched the console's current client-ca.crt while a next certificate waits in it is named.
 */
import { createHash, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Db } from "../db.js";
import { alert, type AlertDeps } from "./alerts.js";
import type { Metric_, ProbeData } from "./shared.js";

/** Fewer days left than this: an alert, with a platform ticket. */
export const CERT_WARN_DAYS = 14;
const DAY_MS = 86_400_000;

/** The certificates a probe's facts name, with their ends. */
export function certEndsOf(metrics: Metric_[]): NonNullable<ProbeData["certs"]> {
  return metrics
    .filter((m) => m.name === "academy_cert_not_after_seconds" && /^[a-z_]{1,40}$/.test(m.labels.cert ?? ""))
    .map((m) => ({ cert: m.labels.cert!, notAfter: new Date(m.value * 1000).toISOString() }))
    .sort((a, b) => a.cert.localeCompare(b.cert));
}

/** The console's probe client certificates as the update helpers fetch them (client-ca.crt beside the certificate). */
export function clientBundle(certFile: string): { sha256: string; count: number } | null {
  let pem: string;
  try {
    pem = readFileSync(join(dirname(certFile), "client-ca.crt"), "utf8");
  } catch {
    return null;
  }
  return {
    sha256: createHash("sha256").update(pem).digest("hex"),
    count: (pem.match(/-----BEGIN CERTIFICATE-----/g) ?? []).length,
  };
}

/**
 * Whether a server's update helper is behind: a next certificate waits in the bundle and the helper fetched another
 * one (or none). Such a server's probe would refuse the console after the switch.
 */
export async function bundleBehind(
  db: Db,
  address: string,
  bundle: { sha256: string; count: number } | null,
): Promise<boolean> {
  if (!bundle || bundle.count < 2) return false;
  const [pin] = await db.admin<{ clientCaSha256: string | null }[]>`
    select client_ca_sha256 from admin.server_probe_pins where address = ${address}`;
  return !!pin && pin.clientCaSha256 !== bundle.sha256;
}

/** Days left until an ISO time, rounded down. */
const daysLeft = (iso: string, now: number) => Math.floor((Date.parse(iso) - now) / DAY_MS);

/** The alerts of one server's certificates: one per certificate with fewer than CERT_WARN_DAYS left. */
export async function certAlerts(deps: AlertDeps, data: ProbeData, now = Date.now()): Promise<void> {
  const prefix = `cert:${data.address}:`;
  const ending = new Map((data.certs ?? []).map((c) => [c.cert, c.notAfter]));
  const open = await deps.db.admin<
    { key: string }[]
  >`select key from admin.server_alerts where key like ${`${prefix}%`}`;
  for (const name of new Set([...open.map((o) => o.key.slice(prefix.length)), ...ending.keys()])) {
    const notAfter = ending.get(name);
    const left = notAfter ? daysLeft(notAfter, now) : CERT_WARN_DAYS;
    await alert(deps, {
      key: `${prefix}${name}`,
      host: data.host,
      metric: "service",
      detail: `Certificate ${name} runs out`,
      value: left,
      limit: CERT_WARN_DAYS,
      on: left < CERT_WARN_DAYS,
      ticket: {
        subject: `Certificate ${name} on ${data.host} runs out in ${left} days`,
        priority: left < 3 ? "urgent" : "high",
        body: `The certificate ${name} on ${data.host} (${data.address}) runs out on ${notAfter}. It should have been renewed by itself: look at its timer there (systemctl list-timers 'academy-*'; journalctl -u academy-host-probe-cert -u academy-lab-ca --since -2d). This ticket hears when it is renewed.`,
      },
      back: `Back to normal: the certificate ${name} on ${data.host} was renewed.`,
    });
  }
}

/** The console's own probe client certificate: an alert with fewer than CERT_WARN_DAYS left. */
export async function ownCertAlert(deps: AlertDeps, certFile: string, now = Date.now()): Promise<void> {
  let notAfter: string;
  try {
    notAfter = new Date(new X509Certificate(readFileSync(certFile)).validTo).toISOString();
  } catch {
    return;
  }
  const left = daysLeft(notAfter, now);
  await alert(deps, {
    key: "cert:console:probe_client",
    host: "console",
    metric: "service",
    detail: "The console's probe client certificate runs out",
    value: left,
    limit: CERT_WARN_DAYS,
    on: left < CERT_WARN_DAYS,
    ticket: {
      subject: `The console's probe client certificate runs out in ${left} days`,
      priority: left < 3 ? "urgent" : "high",
      body: `The console's probe client certificate (${certFile}) runs out on ${notAfter}. It should have been renewed by itself: on the console's server, systemctl status academy-admin-probe-cert.timer; journalctl -u academy-admin-probe-cert --since -2d. This ticket hears when it is renewed.`,
    },
    back: "Back to normal: the console's probe client certificate was renewed.",
  });
}
