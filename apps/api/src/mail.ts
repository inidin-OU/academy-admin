/**
 * The platform's mail, all of it set here (the console's ADR 0002 and 0003, the portal's ADR 0452 and
 * 0455): one SMTP server or Microsoft 365, the sender, and how answers to tickets come back. The
 * portal, the site and the console each read the row and connect themselves; each reports its last
 * successful send or last error into mail_senders, which the Mail page shows per application. How
 * answers to tickets come in is set under Answers (mail-answers.ts, ADR 0006).
 */
import { resolve4, resolveMx } from "node:dns/promises";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { answersRoutes, answersView } from "./mail-answers.js";
import { isConsoleSealed, openSecret } from "./org-audit.js";
import {
  hintOf,
  isMailSealed,
  notReady,
  loopbackHost,
  privateHost,
  probeSmtp,
  readMailSettings,
  sealMail,
  sendAsConsole,
  wayOf,
  type MailRoute,
  type SmtpTls,
  type StoredMail,
} from "./mail-send.js";

/**
 * A domain: a strict lowercase host name, never localhost.
 */
export const REPLY_DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const line = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .refine((s) => !/[\r\n]/.test(s), "one line");
const address = z.string().trim().toLowerCase().max(320).pipe(z.email());
/** A host name or an IP address (IPv6 in brackets or not), one line, nothing a header could carry. */
const host = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(/^([a-z0-9.-]{1,253}|\[?[0-9a-f:.]{2,45}\]?)$/, "a host name or an IP address");

const Smtp = z
  .object({
    host,
    port: z.number().int().min(1).max(65535),
    tls: z.enum(["implicit", "starttls", "none"]),
    // Empty: no sign-in (a relay in the private network that knows this host).
    user: z.union([z.literal(""), line(320)]),
    password: line(500).optional(),
  })
  .strict();

const M365 = z
  .object({
    tenantId: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9.-]{1,253}$/),
    clientId: z
      .string()
      .trim()
      .regex(/^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/),
    sender: address,
    clientSecret: line(1000).optional(),
  })
  .strict();

/** What the Mail page saves. An empty or left-out secret keeps the one saved. */
export const MailSettings = z
  .object({
    route: z.enum(["smtp", "m365"]),
    fromAddress: address,
    fromName: line(120).refine((s) => !/["<>]/.test(s), "no quotes or angle brackets"),
    smtp: Smtp.optional(),
    m365: M365.optional(),
  })
  .strict()
  // TLS is mandatory, except to a relay on this machine (ADR 0030: loopback only).
  .refine((b) => !b.smtp || b.smtp.tls !== "none" || loopbackHost(b.smtp.host), {
    message: "TLS is required for an SMTP server that isn't on this machine",
    path: ["smtp", "tls"],
  });

interface SenderRow {
  app: "console" | "portal" | "site";
  route: MailRoute | null;
  lastOkAt: Date | null;
  lastError: string | null;
  lastErrorAt: Date | null;
  reportedAt: Date | null;
}

const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

/** One application's sending as it reported it: ok (its last attempt went out), failing, or never reported. */
export function senderState(r: Pick<SenderRow, "lastOkAt" | "lastErrorAt"> | undefined): "ok" | "failing" | "unknown" {
  if (!r?.lastOkAt && !r?.lastErrorAt) return "unknown";
  if (!r.lastErrorAt) return "ok";
  if (!r.lastOkAt) return "failing";
  return r.lastErrorAt > r.lastOkAt ? "failing" : "ok";
}

/** One application's line on the Mail page, with what its failure means for the saved settings. */
function senderView(r: SenderRow, s: StoredMail | null) {
  const state = senderState(r);
  return {
    app: r.app,
    route: r.route,
    state,
    lastOkAt: iso(r.lastOkAt),
    lastError: r.lastError,
    // A local relay without STARTTLS, say: the page says which setting to change.
    hint: state === "failing" ? hintOf(r.lastError, s) : null,
    lastErrorAt: iso(r.lastErrorAt),
    reportedAt: iso(r.reportedAt),
  };
}

/** What the mail routes share: the platform's connection, the audit, the settings and the page's view. */
interface MailCtx {
  sql: Sql;
  auth: Auth;
  config: Config;
  view: () => Promise<Awaited<ReturnType<typeof mailView>>>;
}

/** The Mail page's whole state: the saved way, each application's sending, and how answers come in. */
async function mailView(sql: Sql, config: Config) {
  const s = await readMailSettings(sql);
  const senders = await sql<
    SenderRow[]
  >`select app, route, last_ok_at, last_error, last_error_at, reported_at from mail_senders order by app`;
  const answersNow = await answersView(sql);
  const domain = answersNow.address?.split("@")[1] ?? null;
  const resealPending = !!s && (!!s.smtpUrl || [s.smtpPassword, s.m365ClientSecret].some((v) => v && !isMailSealed(v)));
  return {
    settings: s
      ? {
          route: s.route,
          fromAddress: s.fromAddress,
          fromName: s.fromName,
          updatedAt: s.updatedAt.toISOString(),
          smtp: {
            host: s.smtpHost,
            port: s.smtpPort,
            tls: s.smtpTls,
            user: s.smtpUser,
            passwordSet: !!s.smtpPassword,
            privateHost: !!s.smtpHost && privateHost(s.smtpHost),
          },
          m365: {
            tenantId: s.m365TenantId,
            clientId: s.m365ClientId,
            sender: s.m365Sender,
            secretSet: !!s.m365ClientSecret,
          },
        }
      : null,
    // Why the saved way can't send now (null: it can), by the rule every sender applies.
    notReady: s ? notReady(s, config.mailKey) : null,
    resealPending,
    senders: senders.map((r) => senderView(r, s)),
    // How answers by email come in (ADR 0006): the way, its fields, and the last round.
    answers: answersNow,
    mxOk: domain && answersNow.mode === "maildir" ? await mxPointsHere(domain) : null,
    canSeal: !!config.mailKey,
  };
}

/** The Mail page's routes: its view, saving the way, the test message, the check and the answers. */
export function mailRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);

  async function view() {
    return mailView(sql, config);
  }
  const ctx: MailCtx = { sql, auth, config, view };

  app.get("/api/mail", { preHandler: guard("mail", "read") }, view);
  app.put("/api/mail", { preHandler: guard("mail", "write") }, async (req) => saveMailSettings(ctx, req));
  registerMailTest(app, ctx);

  checkRoute(app, sql, config);
  // How answers to tickets come in (Mail → Answers, ADR 0006).
  answersRoutes(app, db, config);
}

type MailBody = z.infer<typeof MailSettings>;
type Seal = (v: string) => Buffer;

/** The SMTP password to store: none without a user, a new one sealed, else the saved one on the same server. */
function smtpPassword(smtp: NonNullable<MailBody["smtp"]>, sameServer: boolean, saved: StoredMail | null, seal: Seal) {
  return !smtp.user ? null : smtp.password ? seal(smtp.password) : sameServer ? (saved?.smtpPassword ?? null) : null;
}

/** The SMTP server to store: a new host or user drops the saved password unless a new one comes along. */
function smtpToSave(body: MailBody, saved: StoredMail | null, seal: Seal) {
  const sameServer = !!body.smtp && saved?.smtpHost === body.smtp.host && (saved?.smtpUser ?? "") === body.smtp.user;
  return body.smtp
    ? {
        host: body.smtp.host,
        port: body.smtp.port,
        tls: body.smtp.tls as SmtpTls,
        user: body.smtp.user || null,
        password: smtpPassword(body.smtp, sameServer, saved, seal),
      }
    : {
        host: saved?.smtpHost ?? null,
        port: saved?.smtpPort ?? null,
        tls: saved?.smtpTls ?? null,
        user: saved?.smtpUser ?? null,
        password: saved?.smtpPassword ?? null,
      };
}

/** The Microsoft 365 app to store: an empty secret keeps the saved one. */
function m365ToSave(body: MailBody, saved: StoredMail | null, seal: Seal) {
  return body.m365
    ? {
        tenantId: body.m365.tenantId,
        clientId: body.m365.clientId.toLowerCase(),
        sender: body.m365.sender,
        secret: body.m365.clientSecret ? seal(body.m365.clientSecret) : (saved?.m365ClientSecret ?? null),
      }
    : {
        tenantId: saved?.m365TenantId ?? null,
        clientId: saved?.m365ClientId ?? null,
        sender: saved?.m365Sender ?? null,
        secret: saved?.m365ClientSecret ?? null,
      };
}

/** Refuses a way that misses what it needs to send, in this order. */
function requireCompleteWay(
  route: MailBody["route"],
  smtp: ReturnType<typeof smtpToSave>,
  m365: ReturnType<typeof m365ToSave>,
) {
  if (route === "smtp" && !(smtp.host && smtp.port && smtp.tls))
    throw new AuthError(400, "smtp_required", "the SMTP server's host, port and TLS mode are missing");
  if (route === "smtp" && smtp.user && !smtp.password)
    throw new AuthError(400, "smtp_password_required", "the SMTP server's password is missing");
  if (route === "m365" && !(m365.tenantId && m365.clientId && m365.sender))
    throw new AuthError(400, "m365_required", "Microsoft 365 needs the tenant, the app and the mailbox");
  if (route === "m365" && !m365.secret)
    throw new AuthError(400, "m365_secret_required", "the app's client secret is missing");
}

/** The audit detail of a save: the way and whether a secret changed, never the secret. */
function savedDetail(body: MailBody) {
  return {
    route: body.route,
    fromAddress: body.fromAddress,
    ...(body.smtp ? { smtpHost: body.smtp.host, smtpPort: body.smtp.port, smtpTls: body.smtp.tls } : {}),
    smtpPasswordChanged: !!body.smtp?.password,
    m365SecretChanged: !!body.m365?.clientSecret,
  };
}

/** PUT /api/mail: checks, seals and stores the way, audits it and answers with the page's view. */
async function saveMailSettings(ctx: MailCtx, req: FastifyRequest) {
  const { sql, auth, config } = ctx;
  const body = MailSettings.parse(req.body);
  const saved = await readMailSettings(sql);
  const secrets = [body.smtp?.password, body.m365?.clientSecret].some(Boolean);
  const mailKey = config.mailKey;
  if (secrets && !mailKey)
    throw new AuthError(409, "no_mail_key", "the console can't seal the secrets (MAIL_SETTINGS_KEY)");
  const seal = (v: string) => {
    if (!mailKey) throw new AuthError(409, "no_mail_key", "the console can't seal the secrets (MAIL_SETTINGS_KEY)");
    return sealMail(mailKey, v);
  };

  const smtp = smtpToSave(body, saved, seal);
  const m365 = m365ToSave(body, saved, seal);
  requireCompleteWay(body.route, smtp, m365);

  const smtpUrl = body.smtp ? null : (saved?.smtpUrl ?? null);
  await sql`
      insert into mail_settings (id, route, smtp_host, smtp_port, smtp_tls, smtp_user, smtp_password, smtp_url, m365_tenant_id, m365_client_id, m365_sender,
        m365_client_secret, from_address, from_name, updated_by, updated_at)
      values (true, ${body.route}, ${smtp.host}, ${smtp.port}, ${smtp.tls}, ${smtp.user}, ${smtp.password}, ${smtpUrl},
        ${m365.tenantId}, ${m365.clientId}, ${m365.sender}, ${m365.secret}, ${body.fromAddress}, ${body.fromName},
        ${req.staff!.id}, now())
      on conflict (id) do update set route = excluded.route, smtp_host = excluded.smtp_host, smtp_port = excluded.smtp_port, smtp_tls = excluded.smtp_tls,
        smtp_user = excluded.smtp_user, smtp_password = excluded.smtp_password, smtp_url = excluded.smtp_url, m365_tenant_id = excluded.m365_tenant_id,
        m365_client_id = excluded.m365_client_id, m365_sender = excluded.m365_sender, m365_client_secret = excluded.m365_client_secret,
        from_address = excluded.from_address, from_name = excluded.from_name, updated_by = excluded.updated_by, updated_at = now()`;
  // The portal and the site take it within 30 s. How answers come in is the Answers tab's (mail-answers.ts).
  await auth.audit(req.staff!.id, "mail_settings_saved", savedDetail(body), req.ip);
  return ctx.view();
}

/**
 * A test message sent by the console itself, the way the Mail page set, to the team member who asks.
 * Its result goes into the console's own line of mail_senders.
 */
function registerMailTest(app: FastifyInstance, ctx: MailCtx) {
  const { sql, auth, config } = ctx;
  app.post("/api/mail/test", { preHandler: guard("mail", "write") }, async (req, reply) => {
    const site = config.mail.siteName;
    try {
      const route = await sendAsConsole(sql, config.mailKey, {
        to: req.staff!.email,
        subject: `${site}: test message from the admin console`,
        text: `This is a test message from the ${site} admin console, sent with the platform's mail settings (Mail). Nothing needs to be done.`,
        html: `<p>This is a test message from the ${escapeHtml(site)} admin console, sent with the platform's mail settings (Mail). Nothing needs to be done.</p>`,
      });
      await auth.audit(req.staff!.id, "mail_test", { route, ok: true }, req.ip);
      return { ok: true, route };
    } catch {
      await auth.audit(req.staff!.id, "mail_test", { ok: false }, req.ip);
      const [r] = await sql<{ lastError: string | null }[]>`select last_error from mail_senders where app = 'console'`;
      return reply.code(502).send({ error: "mail_failed", message: r?.lastError ?? "the test couldn't be sent" });
    }
  });
}

/**
 * Mail → Check: the console connects to the saved SMTP server the way the portal and the site will
 * (TLS as set, sign-in) and sends nothing; the page calls it after every save. Microsoft 365 isn't
 * checked here (its test message is). Nothing goes into mail_senders: that is each application's own.
 */
function checkRoute(app: FastifyInstance, sql: Sql, config: Config) {
  app.post("/api/mail/check", { preHandler: guard("mail", "write") }, async () => {
    const s = await readMailSettings(sql);
    const way = wayOf(s, config.mailKey);
    if (typeof way === "string") return { ok: false, checked: false, reason: way, hint: null };
    if (way.route !== "smtp" || !config.mailKey) return { ok: true, checked: false, reason: null, hint: null };
    const reason = await probeSmtp(way, config.mailKey);
    return { ok: !reason, checked: true, reason, hint: hintOf(reason, s) };
  });
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/** An smtp:// or smtps:// address split into the Mail page's fields (the one-time import, the re-seal). */
export function splitSmtpUrl(
  url: string,
): { host: string; port: number; tls: SmtpTls; user: string | null; password: string | null } | null {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== "smtp:" && u.protocol !== "smtps:") return null;
    const h = u.hostname.toLowerCase();
    if (!/^([a-z0-9.-]{1,253}|\[[0-9a-f:.]{2,45}\])$/.test(h)) return null;
    const implicit = u.protocol === "smtps:";
    const port = u.port ? Number(u.port) : implicit ? 465 : 587;
    const user = u.username ? decodeURIComponent(u.username) : null;
    // smtp:// used STARTTLS only where the server offered it; now it is required, except on this machine
    // (ADR 0030). There the old address most likely names a relay that takes mail without it (a local
    // Postfix does, refusing STARTTLS with 502): it stays without TLS, as it ran before.
    return {
      host: h,
      port,
      tls: implicit ? "implicit" : loopbackHost(h) ? "none" : "starttls",
      user,
      password: user && u.password ? decodeURIComponent(u.password) : null,
    };
  } catch {
    return null;
  }
}

/**
 * At every start of the console (main.ts), until nothing is left to do: what CONSOLE_KMS_KEY sealed
 * before the mail had its own key is sealed again with MAIL_SETTINGS_KEY, and the old SMTP address is
 * split into the fields. Runs as the tables' owner; idempotent; without both keys it leaves everything
 * as it is ("waiting").
 */
export async function resealMail(
  admin: Sql,
  keys: { consoleKey: Buffer | null; mailKey: Buffer | null },
): Promise<"nothing" | "resealed" | "waiting"> {
  const [s] = await admin<{ smtpUrl: Buffer | null; smtpPassword: Buffer | null; m365ClientSecret: Buffer | null }[]>`
    select smtp_url, smtp_password, m365_client_secret from platform.mail_settings`;
  if (!s) return "nothing";
  const old = (v: Buffer | null) => !!v && !isMailSealed(v);
  if (!s.smtpUrl && !old(s.smtpPassword) && !old(s.m365ClientSecret)) return "nothing";
  if (!keys.consoleKey || !keys.mailKey) return "waiting";
  const consoleKey = keys.consoleKey;
  const mailKey = keys.mailKey;
  const reseal = (v: Buffer | null) =>
    v && old(v) && isConsoleSealed(v) ? sealMail(mailKey, openSecret(consoleKey, v)) : v;
  const smtp = s.smtpUrl && isConsoleSealed(s.smtpUrl) ? splitSmtpUrl(openSecret(consoleKey, s.smtpUrl)) : null;
  await admin.begin(async (tx) => {
    if (smtp) {
      await tx`update platform.mail_settings set smtp_url = null, smtp_host = ${smtp.host}, smtp_port = ${smtp.port}, smtp_tls = ${smtp.tls},
        smtp_user = ${smtp.user}, smtp_password = ${smtp.password ? sealMail(mailKey, smtp.password) : null}`;
    } else {
      // An address that can't be read is dropped: the Mail page then asks for the SMTP server.
      await tx`update platform.mail_settings set smtp_url = null, smtp_password = ${reseal(s.smtpPassword)}`;
    }
    await tx`update platform.mail_settings set m365_client_secret = ${reseal(s.m365ClientSecret)}`;
  });
  return "resealed";
}

/**
 * The portal's mail settings from its settings file, sealed into mail_settings once, while nothing is
 * saved here (install.sh --portal-settings, --db-setup after a move): a running installation keeps
 * mailing as it did. Returns what it did. The values come on stdin (mail-import-cli.ts), never as
 * arguments.
 */
export async function importPortalMail(
  sql: Sql,
  mailKey: Buffer | null,
  env: Record<string, string>,
): Promise<"imported" | "kept" | "nothing" | "no_table"> {
  const [table] = await sql<{ there: boolean }[]>`select to_regclass('mail_settings') is not null as there`;
  if (!table?.there) return "no_table";
  const [had] = await sql`select 1 from mail_settings`;
  if (had) return "kept";
  const way = portalWay(env);
  const { v, route } = way;
  if (!route) return "nothing";
  if (!mailKey) throw new Error("MAIL_SETTINGS_KEY is missing: the console can't seal the portal's mail settings");
  const answers = portalAnswers(v);
  const sender = route === "m365" ? v("M365_SENDER").toLowerCase() : way.fromAddress;
  if (!z.email().safeParse(sender).success)
    throw new Error("the portal's sender (MAIL_FROM or M365_SENDER) isn't an email address");
  const row = portalRow(way, mailKey);
  await sql`
    insert into mail_settings (id, route, smtp_host, smtp_port, smtp_tls, smtp_user, smtp_password, m365_tenant_id, m365_client_id, m365_sender, m365_client_secret,
      from_address, from_name, reply_domain, replies_by_email, inbound_authserv_id, answers_address)
    values (true, ${route}, ${row.smtpHost}, ${row.smtpPort}, ${row.smtpTls}, ${row.smtpUser},
      ${row.smtpPassword},
      ${row.tenantId}, ${row.clientId}, ${row.m365Sender},
      ${row.clientSecret}, ${sender}, ${way.fromName.replace(/["<>\r\n]/g, "").slice(0, 120)},
      ${answers.replyDomain}, ${answers.repliesByEmail}, ${answers.authservId},
      'support@' || ${answers.replyDomain}::text)
    on conflict (id) do nothing`;
  return "imported";
}

/** One value of the portal's settings file, trimmed ("" when it is missing). */
type PortalValue = (k: string) => string;

/** The portal's way to send from its settings file: the sender's name and address, M365 or SMTP, or none. */
function portalWay(env: Record<string, string>) {
  const v: PortalValue = (k: string) => env[k]?.trim() || "";
  const from = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(v("MAIL_FROM"));
  const fromName = (from?.[1] ?? "").trim() || "Academy";
  const fromAddress = (from?.[2] ?? v("MAIL_FROM")).trim().toLowerCase();
  const m365 = v("M365_TENANT_ID") && v("M365_CLIENT_ID") && v("M365_CLIENT_SECRET") && v("M365_SENDER");
  const smtp = v("SMTP_URL") ? splitSmtpUrl(v("SMTP_URL")) : null;
  const route = m365 ? "m365" : smtp ? "smtp" : null;
  return { v, fromName, fromAddress, m365, smtp, route };
}

/** How answers by email came in at the portal: its reply domain, whether replies were on, its authserv-id. */
function portalAnswers(v: PortalValue) {
  const domain = v("MAIL_REPLY_DOMAIN").toLowerCase();
  const replyDomain = REPLY_DOMAIN.test(domain) ? domain : null;
  const authserv = v("MAIL_INBOUND_AUTHSERV_ID").toLowerCase();
  return {
    replyDomain,
    repliesByEmail: !!replyDomain && !!(v("MAIL_LMTP_PORT") || v("MAIL_RELAY_DIR")),
    authservId: /^[a-z0-9.-]{1,253}$/.test(authserv) ? authserv : null,
  };
}

/** The server and app columns of the imported row, secrets sealed with the mail key (SMTP's first). */
function portalRow(way: ReturnType<typeof portalWay>, mailKey: Buffer) {
  const { v, smtp, m365 } = way;
  return {
    smtpHost: smtp?.host ?? null,
    smtpPort: smtp?.port ?? null,
    smtpTls: smtp?.tls ?? null,
    smtpUser: smtp?.user ?? null,
    smtpPassword: smtp?.password ? sealMail(mailKey, smtp.password) : null,
    tenantId: m365 ? v("M365_TENANT_ID") : null,
    clientId: m365 ? v("M365_CLIENT_ID").toLowerCase() : null,
    m365Sender: m365 ? v("M365_SENDER").toLowerCase() : null,
    clientSecret: m365 ? sealMail(mailKey, v("M365_CLIENT_SECRET")) : null,
  };
}

const PORTAL_MAIL_KEYS = [
  "SMTP_URL",
  "M365_TENANT_ID",
  "M365_CLIENT_ID",
  "M365_CLIENT_SECRET",
  "M365_SENDER",
  "MAIL_FROM",
  "MAIL_REPLY_DOMAIN",
  "MAIL_INBOUND_AUTHSERV_ID",
  "MAIL_LMTP_PORT",
  "MAIL_RELAY_DIR",
];

/** KEY=value lines as a systemd environment file has them (quotes around a value taken off); only the mail's. */
export function parsePortalEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!m || !PORTAL_MAIL_KEYS.includes(m[1]!) || m[1]! in out) continue;
    out[m[1]!] = m[2]!.trim().replace(/^"(.*)"$|^'(.*)'$/, "$1$2");
  }
  return out;
}

/** Whether the reply domain's mail exchanger points at the domain's own address (null: DNS can't tell). */
export async function mxPointsHere(domain: string): Promise<boolean | null> {
  try {
    const own = await resolve4(domain).catch(() => [] as string[]);
    for (const mx of await resolveMx(domain)) {
      const ips = mx.exchange === domain ? own : await resolve4(mx.exchange).catch(() => [] as string[]);
      if (ips.some((ip) => own.includes(ip))) return true;
    }
    return false;
  } catch (err) {
    const code = (err as { code?: string }).code;
    return code === "ENODATA" || code === "ENOTFOUND" ? false : null;
  }
}
