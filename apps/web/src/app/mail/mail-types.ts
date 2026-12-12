// The Mail page's types and pure helpers: routes, TLS modes, hints, drafts and the loopback rule for SMTP without TLS.
import type { Answers } from "./answers-panel";

export type Route = "smtp" | "m365";
export type Tls = "implicit" | "starttls" | "none";
export type App = "console" | "portal" | "site";
/** What a known failure means for the saved settings (the API's mail-send.ts hintOf). */
export type Hint = "starttls_missing_local" | "starttls_missing" | "not_tls_from_start" | "tls_too_old";

export interface Sender {
  app: App;
  route: Route | null;
  state: "ok" | "failing" | "unknown";
  lastOkAt: string | null;
  lastError: string | null;
  hint: Hint | null;
  lastErrorAt: string | null;
  reportedAt: string | null;
}

export interface Mail {
  settings: {
    route: Route;
    fromAddress: string;
    fromName: string;
    updatedAt: string;
    smtp: {
      host: string | null;
      port: number | null;
      tls: Tls | null;
      user: string | null;
      passwordSet: boolean;
      privateHost: boolean;
    };
    m365: { tenantId: string | null; clientId: string | null; sender: string | null; secretSet: boolean };
  } | null;
  notReady: string | null;
  resealPending: boolean;
  senders: Sender[];
  answers: Answers;
  mxOk: boolean | null;
  canSeal: boolean;
}

/** Mail → Check: whether the console reached the saved SMTP server the way the applications will. */
export interface Check {
  ok: boolean;
  checked: boolean;
  reason: string | null;
  hint: Hint | null;
}

export interface Draft {
  route: Route;
  fromAddress: string;
  fromName: string;
  smtpHost: string;
  smtpPort: string;
  smtpTls: Tls;
  smtpUser: string;
  smtpPassword: string;
  tenantId: string;
  clientId: string;
  sender: string;
  clientSecret: string;
}

const hostOf = (host: string) =>
  host
    .trim()
    .replace(/^\[|\]$/g, "")
    .toLowerCase();

/**
 * This machine: localhost, 127/8, ::1, the only place a server may be reached without TLS (the API's
 * mail-send.ts loopbackHost, ADR 0030). A relay here (a local Postfix) usually takes mail without TLS.
 */
export function loopbackHost(host: string): boolean {
  const h = hostOf(host);
  return h === "localhost" || h === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

/**
 * The draft after the server's host changed: moving to a server on this machine takes "No TLS" (and
 * port 25 instead of the untouched 587) while STARTTLS was only the default, as a local Postfix
 * without TLS needs. The person can still choose STARTTLS for a relay that offers it.
 */
export function withHost(d: Draft, host: string): Draft {
  const toLocal = loopbackHost(host) && !loopbackHost(d.smtpHost) && d.smtpTls === "starttls";
  return {
    ...d,
    smtpHost: host,
    ...(toLocal ? { smtpTls: "none" as const, ...(d.smtpPort === "587" ? { smtpPort: "25" } : {}) } : {}),
  };
}
