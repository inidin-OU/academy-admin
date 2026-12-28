// Sending the platform's mail from the console (ADR 0003): SMTP (TLS 1.3, or none on this machine only) or M365.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import nodemailer from "nodemailer";
import type { Sql } from "./db.js";
import { entryOf, failureOf, logMail } from "./mail-log.js";
import { thirdPartyTls } from "./pq-tls.js";
import { unreadBody, warnIgnored } from "./ignored.js";

/*
 * Sending the platform's mail (the console's ADR 0003, the portal's ADR 0455): one SMTP server or
 * Microsoft 365, as the Mail page saved it in platform.mail_settings. The portal, the site and the
 * console each read the row and connect themselves; this is the console's copy (its test mail and,
 * later, its own notices). The secrets are sealed with MAIL_SETTINGS_KEY, which opens nothing else.
 */

/** The sender's state for the Mail page that couldn't be written: the page shows the last one until the next mail. */
const senderStateLost = warnIgnored(
  "mail.sender-state",
  "the sender's state couldn't be written: the Mail page shows the last one",
);
const MAIL_PREFIX = Buffer.from("MK1");
const MAIL_AAD = "mail-secret";

/** Whether a value is sealed with the mail key (`MK1` | iv | tag | ciphertext). */
export const isMailSealed = (sealed: Buffer | null | undefined) =>
  !!sealed && sealed.length > MAIL_PREFIX.length + 28 && sealed.subarray(0, MAIL_PREFIX.length).equals(MAIL_PREFIX);

/** AES-256-GCM with MAIL_SETTINGS_KEY, AAD "mail-secret": `MK1` | iv(12) | tag(16) | ciphertext. */
export function sealMail(key: Buffer, secret: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(MAIL_AAD));
  const body = Buffer.concat([cipher.update(Buffer.from(secret, "utf8")), cipher.final()]);
  return Buffer.concat([MAIL_PREFIX, iv, cipher.getAuthTag(), body]);
}

export function openMail(key: Buffer, sealed: Buffer): string {
  if (!isMailSealed(sealed))
    throw new Error("not sealed with the mail key yet: the console re-seals it at its start (MAIL_SETTINGS_KEY)");
  const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(3, 15));
  decipher.setAAD(Buffer.from(MAIL_AAD));
  decipher.setAuthTag(sealed.subarray(15, 31));
  return Buffer.concat([decipher.update(sealed.subarray(31)), decipher.final()]).toString("utf8");
}

/**
 * A loopback or private address: localhost, 127/8, 10/8, 172.16/12, 192.168/16, ::1, fc00::/7, for the
 * hint about a relay without STARTTLS. A name is never private here: DNS could point it anywhere later.
 */
export function privateHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost") return true;
  const v = isIP(h);
  if (v === 4) {
    const [a, b] = h.split(".").map(Number) as [number, number];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (v === 6) return h === "::1" || /^f[cd][0-9a-f]{0,2}:/.test(h);
  return false;
}

/**
 * A loopback address (localhost, 127/8, ::1), the only place an SMTP server may be reached without TLS
 * (ADR 0030: the local relay on 127.0.0.1:25). A server elsewhere in the private network needs TLS.
 */
export function loopbackHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost") return true;
  const v = isIP(h);
  if (v === 4) return h.split(".")[0] === "127";
  return v === 6 && h === "::1";
}

export type MailRoute = "smtp" | "m365";
export type SmtpTls = "implicit" | "starttls" | "none";

/** The row as stored, secrets still sealed. */
export interface StoredMail {
  route: MailRoute;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpTls: SmtpTls | null;
  smtpUser: string | null;
  smtpPassword: Buffer | null;
  smtpUrl: Buffer | null;
  m365TenantId: string | null;
  m365ClientId: string | null;
  m365Sender: string | null;
  m365ClientSecret: Buffer | null;
  fromAddress: string;
  fromName: string;
  updatedAt: Date;
}

export async function readMailSettings(sql: Sql): Promise<StoredMail | null> {
  const [s] = await sql<StoredMail[]>`
    select route, smtp_host, smtp_port, smtp_tls, smtp_user, smtp_password, smtp_url, m365_tenant_id, m365_client_id, m365_sender,
      m365_client_secret, from_address, from_name, updated_at
    from mail_settings`;
  return s ?? null;
}

/** One message the console sends: the mail's parts, and what only its log keeps. */
export interface Message {
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  headers?: Record<string, string>;
  /** The kind of mail for the mail log (`ticket_new`, `mail_test` …); never sent. */
  kind?: string;
  /** The organisation the mail is about, for the mail log (an id); never sent. */
  tenantId?: string | null;
}

/** A way that sends one message; the Message-ID where the way gives one (SMTP), for the mail log's hash. */
export interface Sender {
  route: MailRoute;
  send(mail: Message): Promise<string | null | void>;
}

/** A saved way that can send, with what it needs (secrets still sealed). */
export type Way =
  | { route: "smtp"; host: string; port: number; tls: SmtpTls; user: string | null; password: Buffer | null }
  | { route: "m365"; tenantId: string; clientId: string; sender: string; secret: Buffer };

/** The way the saved settings send, or why they can't yet. */
export function wayOf(s: StoredMail | null, key: Buffer | null): Way | string {
  if (!s) return "no mail is set up under Mail";
  if (!key) return "MAIL_SETTINGS_KEY is missing: the sealed mail settings can't be opened";
  if (s.route === "smtp") {
    if (s.smtpUrl && !s.smtpPort)
      return "the console hasn't re-sealed the SMTP server yet (its start does, with MAIL_SETTINGS_KEY)";
    if (!s.smtpHost || !s.smtpPort || !s.smtpTls) return "the SMTP server isn't complete under Mail";
    if (s.smtpTls === "none" && !loopbackHost(s.smtpHost))
      return "TLS is required for an SMTP server that isn't on this machine (loopback)";
    if (s.smtpPassword && !isMailSealed(s.smtpPassword))
      return "the console hasn't re-sealed the SMTP password yet (its start does)";
    return {
      route: "smtp",
      host: s.smtpHost,
      port: s.smtpPort,
      tls: s.smtpTls,
      user: s.smtpUser,
      password: s.smtpPassword,
    };
  }
  if (!s.m365TenantId || !s.m365ClientId || !s.m365Sender || !s.m365ClientSecret)
    return "Microsoft 365 isn't complete under Mail";
  if (!isMailSealed(s.m365ClientSecret))
    return "the console hasn't re-sealed the Microsoft 365 secret yet (its start does)";
  return {
    route: "m365",
    tenantId: s.m365TenantId,
    clientId: s.m365ClientId,
    sender: s.m365Sender,
    secret: s.m365ClientSecret,
  };
}

/** Why the saved settings can't send yet, or null. */
export function notReady(s: StoredMail | null, key: Buffer | null): string | null {
  const way = wayOf(s, key);
  return typeof way === "string" ? way : null;
}

/** `"Name" <address>`. */
export const fromLine = (name: string, address: string) =>
  name ? `"${name.replace(/["\\\r\n]/g, "")}" <${address}>` : address;

type SmtpWay = Extract<Way, { route: "smtp" }>;

/**
 * nodemailer for the saved SMTP server: TLS as set (required unless "none"), the certificate checked,
 * TLS 1.3 with the post-quantum hybrid first (ADR 0030; a provider may fall back to X25519).
 */
function smtpTransport(way: SmtpWay, key: Buffer, wait = { connect: 15_000, socket: 30_000 }) {
  const { host, tls } = way;
  return nodemailer.createTransport({
    host,
    port: way.port,
    secure: tls === "implicit",
    requireTLS: tls === "starttls",
    ignoreTLS: tls === "none",
    ...(way.user ? { auth: { user: way.user, pass: way.password ? openMail(key, way.password) : "" } } : {}),
    connectionTimeout: wait.connect,
    greetingTimeout: wait.connect,
    socketTimeout: wait.socket,
    tls: thirdPartyTls({
      rejectUnauthorized: true,
      ...(isIP(host.replace(/^\[|\]$/g, "")) ? {} : { servername: host }),
    }),
  });
}

/**
 * Connects to the saved SMTP server the way every application will (greeting, EHLO, TLS as set,
 * sign-in) and sends nothing: null when it works, else the reason without addresses. Mail → Check.
 */
export async function probeSmtp(way: SmtpWay, key: Buffer): Promise<string | null> {
  const transport = smtpTransport(way, key, { connect: 8_000, socket: 10_000 });
  try {
    await transport.verify();
    return null;
  } catch (err) {
    return reasonOf(err);
  } finally {
    transport.close();
  }
}

/** What a known failure means for the saved settings, as a code the Mail page explains. */
export type MailHint = "starttls_missing_local" | "starttls_missing" | "not_tls_from_start" | "tls_too_old";

/**
 * The hint for a reported failure: a server that offers no STARTTLS (on this machine or in the
 * private network that is usually a relay that takes mail without TLS, as a local Postfix does), or a
 * port that doesn't speak TLS from the start, or a server without TLS 1.3 (ADR 0030: refused). Null when
 * the reason says nothing the settings can fix.
 */
export function hintOf(
  reason: string | null | undefined,
  s: Pick<StoredMail, "route" | "smtpHost" | "smtpTls"> | null,
): MailHint | null {
  if (!reason || !s || s.route !== "smtp" || !s.smtpHost) return null;
  if (s.smtpTls === "starttls" && /STARTTLS/i.test(reason))
    return loopbackHost(s.smtpHost) ? "starttls_missing_local" : "starttls_missing";
  // OpenSSL's words for a server that offers nothing from TLS 1.3 on.
  if (s.smtpTls !== "none" && /protocol version|unsupported protocol|no protocols available/i.test(reason))
    return "tls_too_old";
  if (s.smtpTls === "implicit" && /wrong version number|packet length too long|unknown protocol/i.test(reason))
    return "not_tls_from_start";
  return null;
}

/** The sender of a way (from wayOf) with the saved sender's name and address. */
export function senderOf(
  way: Way,
  from: Pick<StoredMail, "fromName" | "fromAddress">,
  key: Buffer,
  fetcher: typeof fetch = fetch,
): Sender {
  if (way.route === "smtp") {
    const transport = smtpTransport(way, key);
    const line = fromLine(from.fromName, from.fromAddress);
    return {
      route: "smtp",
      async send(mail) {
        const info = await transport.sendMail({ from: line, ...mail });
        return typeof info.messageId === "string" ? info.messageId : null;
      },
    };
  }
  const graph = new GraphSender(
    { tenantId: way.tenantId, clientId: way.clientId, clientSecret: openMail(key, way.secret), sender: way.sender },
    from.fromName,
    fetcher,
  );
  return { route: "m365", send: (mail) => graph.send(mail) };
}

/** A failure's reason without the addresses in it (the console's sender table shows it to the team). */
export const reasonOf = (err: unknown) =>
  (err instanceof Error ? err.message : String(err))
    .replace(/[^\s<>@"]+@[^\s<>@"]+/g, "(address)")
    .replace(/[\r\n]+/g, " ")
    .slice(0, 500);

/** Microsoft 365 via Graph sendMail, as an Entra ID app with Mail.Send (client credentials). */
export class GraphSender {
  private token: { value: string; expiresAt: number } | null = null;
  constructor(
    private readonly cfg: {
      tenantId: string;
      clientId: string;
      clientSecret: string;
      sender: string;
      loginUrl?: string;
      graphUrl?: string;
    },
    private readonly name: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  private get login() {
    return (this.cfg.loginUrl ?? "https://login.microsoftonline.com").replace(/\/$/, "");
  }
  private get graph() {
    return (this.cfg.graphUrl ?? "https://graph.microsoft.com").replace(/\/$/, "");
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const res = await this.fetcher(`${this.login}/${encodeURIComponent(this.cfg.tenantId)}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: this.cfg.clientId,
        client_secret: this.cfg.clientSecret,
        scope: `${this.graph}/.default`,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(unreadBody("mail.m365", {}))) as {
      access_token?: string;
      expires_in?: number;
      error_description?: string;
    };
    if (!res.ok || !body.access_token)
      throw new Error(
        `Microsoft 365 sign-in failed (${res.status}): ${body.error_description?.split("\r\n")[0] ?? "no token"}`,
      );
    this.token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
    return this.token.value;
  }

  async send(mail: Message): Promise<void> {
    const message = {
      subject: mail.subject,
      body: { contentType: "HTML", content: mail.html },
      toRecipients: [{ emailAddress: { address: mail.to } }],
      ...(mail.replyTo ? { replyTo: [{ emailAddress: { address: mail.replyTo } }] } : {}),
      from: { emailAddress: { address: this.cfg.sender, ...(this.name ? { name: this.name } : {}) } },
    };
    const post = async (token: string) =>
      this.fetcher(`${this.graph}/v1.0/users/${encodeURIComponent(this.cfg.sender)}/sendMail`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ message, saveToSentItems: false }),
        signal: AbortSignal.timeout(15_000),
      });
    let res = await post(await this.accessToken());
    if (res.status === 401) {
      this.token = null;
      res = await post(await this.accessToken());
    }
    if (res.status !== 202 && !res.ok) {
      const body = (await res.json().catch(unreadBody("mail.m365", {}))) as {
        error?: { code?: string; message?: string };
      };
      throw new Error(
        `Microsoft 365 sendMail failed (${res.status}${body.error?.code ? ` ${body.error.code}` : ""}): ${body.error?.message ?? ""}`,
      );
    }
  }
}

/** The console's own line in mail_senders: its last success, or its last failure's reason. */
export async function reportConsole(sql: Sql, route: MailRoute | null, error: string | null): Promise<void> {
  await sql`
    update mail_senders set route = coalesce(${route}, route),
      last_ok_at = case when ${error}::text is null then now() else last_ok_at end,
      last_error = coalesce(${error}, last_error),
      last_error_at = case when ${error}::text is null then last_error_at else now() end,
      reported_at = now()
    where app = 'console'`;
}

/**
 * Sends one message the way the Mail page set, as the console, notes the result in its line of mail_senders and
 * the message in the mail log (ADR 0050). Throws with the reason when it can't.
 */
export async function sendAsConsole(
  sql: Sql,
  key: Buffer | null,
  mail: Message,
  make: (way: Way, from: Pick<StoredMail, "fromName" | "fromAddress">, key: Buffer) => Sender = senderOf,
): Promise<MailRoute> {
  const { kind: _kind, tenantId: _tenantId, ...message } = mail;
  const s = await readMailSettings(sql);
  const way = wayOf(s, key);
  if (typeof way === "string" || !s || !key) {
    const why = typeof way === "string" ? way : "no mail is set up under Mail";
    await reportConsole(sql, s?.route ?? null, why).catch(senderStateLost);
    await logMail(sql, entryOf(mail, "none", { result: "deferred", code: "not_configured", error: why }));
    throw new Error(why);
  }
  let sender: Sender;
  let messageId: string | null | void;
  try {
    sender = make(way, s, key);
    messageId = await sender.send(message);
  } catch (err) {
    const reason = reasonOf(err);
    await reportConsole(sql, way.route, reason).catch(senderStateLost);
    await logMail(sql, entryOf(mail, way.route, { ...failureOf(err), error: reason }));
    throw err;
  }
  await reportConsole(sql, sender.route, null).catch(senderStateLost);
  await logMail(sql, entryOf(mail, sender.route, { result: "sent", messageId }));
  return sender.route;
}
