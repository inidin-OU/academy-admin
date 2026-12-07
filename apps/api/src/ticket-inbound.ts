import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { openMail, isMailSealed } from "./mail-send.js";
import { graphMailbox, imapMailbox, maildirMailbox, type Mailbox } from "./mailbox.js";
import { parseMail, type ParsedMail } from "./mime.js";

/*
 * Answers to tickets by email, received by the console (its ADR 0006; before, by the portal's own
 * Postfix, the portal's ADR 0030). Every minute the console reads the mailbox set under Mail → Answers
 * (IMAP with TLS, Microsoft 365 through Graph, or a Maildir a mail server on this machine delivers
 * into), and for each mail:
 *   - finds the ticket by the plus address it went to (<local>+<token>@<domain> of the answers' address);
 *   - drops automatic replies and bounces, and mails over 25 MB;
 *   - requires DMARC to pass in the Authentication-Results of the configured authserv-id (Microsoft
 *     365: of Exchange's own topmost header), and the sender to be the token's person (an
 *     organisation's address: still one of its administrators);
 *   - writes the answer, without the quoted email below it, into the ticket (attachments are not
 *     taken: the message says to upload them in the portal);
 * and deletes the mail from the mailbox afterwards, also a refused one. The console's log keeps why a
 * mail was refused, never its content or sender.
 */

export const MAX_MAIL_BYTES = 25 * 1024 * 1024;
const ROUND_MS = 60_000;
const TOKEN = /^[a-z2-7]{16,40}$/;

export type AnswersMode = "off" | "imap" | "m365" | "maildir";

interface AnswersRow {
  answersMode: AnswersMode;
  answersAddress: string | null;
  imapHost: string | null;
  imapPort: number | null;
  imapUser: string | null;
  imapPassword: Buffer | null;
  maildirPath: string | null;
  inboundAuthservId: string | null;
  m365TenantId: string | null;
  m365ClientId: string | null;
  m365ClientSecret: Buffer | null;
}

export async function readAnswers(sql: Sql): Promise<AnswersRow | null> {
  const [r] = await sql<AnswersRow[]>`
    select answers_mode, answers_address, imap_host, imap_port, imap_user, imap_password, maildir_path, inbound_authserv_id,
      m365_tenant_id, m365_client_id, m365_client_secret
    from mail_settings`;
  return r ?? null;
}

/** The answers' address split: local part and domain, or null. */
export function addressParts(a: string | null): { local: string; domain: string } | null {
  const m = /^([a-z0-9._-]{1,64})@((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})$/.exec(
    (a ?? "").toLowerCase(),
  );
  return m ? { local: m[1] ?? "", domain: m[2] ?? "" } : null;
}

/** The token of the first recipient that is a plus address of the answers' address. */
export function tokenOf(mail: ParsedMail, address: { local: string; domain: string }): string | null {
  const fields = ["delivered-to", "x-original-to", "to", "cc", "envelope-to"].flatMap((h) => mail.headers.get(h) ?? []);
  const local = address.local.replace(/[.]/g, "\\.");
  const domain = address.domain.replace(/[.]/g, "\\.");
  const re = new RegExp(`(?:^|[\\s<,;:"])${local}\\+([a-z2-7]{16,40})@${domain}(?=$|[\\s>,;"])`, "i");
  for (const f of fields) {
    const m = re.exec(f);
    const token = m?.[1]?.toLowerCase();
    if (token && TOKEN.test(token)) return token;
  }
  return null;
}

/** An automatic reply or a bounce (RFC 3834, the usual headers, the mailer daemon). */
export function automatic(mail: ParsedMail): boolean {
  const auto = (mail.headers.get("auto-submitted")?.[0] ?? "").toLowerCase();
  const precedence = (mail.headers.get("precedence")?.[0] ?? "").toLowerCase();
  const type = (mail.headers.get("content-type")?.[0] ?? "").toLowerCase();
  return (
    (!!auto && auto !== "no") ||
    mail.headers.has("x-autoreply") ||
    mail.headers.has("x-autorespond") ||
    ["bulk", "junk", "list", "auto_reply"].includes(precedence) ||
    type.includes("multipart/report") ||
    !mail.from ||
    /^(mailer-daemon|postmaster)@/.test(mail.from)
  );
}

/**
 * DMARC passed, as the receiving server says: in the Authentication-Results whose authserv-id is the
 * configured one (RFC 8601), or for Microsoft 365 without one, in Exchange's own topmost header.
 */
export function dmarcPassed(mail: ParsedMail, servId: string | null, mode: AnswersMode): boolean {
  const all = mail.headers.get("authentication-results") ?? [];
  const passes = (v: string) =>
    v
      .split(";")
      .slice(1)
      .some((r) => /^\s*dmarc\s*=\s*pass\b/i.test(r));
  // The topmost header of our own server counts, nothing below it: a sender may put a forged one of
  // the same authserv-id into the mail, which lands under the one our server adds.
  if (servId) {
    const ours = all.find((v) => (v.split(";")[0] ?? "").trim().toLowerCase().split(/\s+/)[0] === servId);
    return !!ours && passes(ours);
  }
  if (mode !== "m365") return false;
  const top = all[0] ?? "";
  return /(^|;)\s*dmarc\s*=\s*pass\b/i.test(top);
}

/** The answer above the quoted email (as the portal's stripQuoted did). */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const starts = [
    /^\s*(On|Am|Le|El|Il giorno)\b.*\b(wrote|schrieb|a écrit|escribió|ha scritto)\b.*:\s*$/i,
    /^\s*-{2,}\s*(Original Message|Ursprüngliche Nachricht|Message d.origine|Mensaje original|Messaggio originale)\s*-{2,}/i,
    /^\s*_{10,}\s*$/,
    /^\s*(From|Von|De|Da)\s*:\s.+$/i,
    /^-- $/,
  ];
  const cut = lines.findIndex((line, i) => {
    if (starts.some((r) => r.test(line))) return true;
    return (
      /^\s*(On|Am|Le|El|Il giorno)\b/i.test(line) &&
      /\b(wrote|schrieb|a écrit|escribió|ha scritto)\s*:?\s*$/i.test(lines[i + 1] ?? "")
    );
  });
  const kept = (cut >= 0 ? lines.slice(0, cut) : lines).filter((line) => !/^\s*>/.test(line));
  return kept.join("\n").trim();
}

export type Outcome = { ok: true } | { ok: false; reason: string };

/** One mail: whether it went into its ticket, or why not (never its content). */
export async function receive(db: Db, raw: Buffer, s: AnswersRow): Promise<Outcome> {
  const address = addressParts(s.answersAddress);
  if (!address) return { ok: false, reason: "no answers' address set" };
  const mail = await parseMail(raw);
  if (automatic(mail)) return { ok: false, reason: "automatic reply or bounce" };
  const token = tokenOf(mail, address);
  if (!token) return { ok: false, reason: "not a ticket's reply address" };
  if (!dmarcPassed(mail, s.inboundAuthservId, s.answersMode)) return { ok: false, reason: "DMARC did not pass" };
  const [k] = await db.admin<{ side: string; userId: string | null }[]>`
    select side, user_id from platform.support_ticket_mail_tokens where token = ${token}`;
  if (!k) return { ok: false, reason: "unknown reply address" };
  // An organisation's address answers only while its person still administers it.
  if (k.side === "organisation") {
    const [u] = k.userId
      ? await db.core<{ ok: boolean }[]>`
          select not external and roles && array['global_admin', 'org_admin'] as ok from users
          where id = ${k.userId} and erased_at is null and suspended_at is null`
      : [];
    if (!u?.ok) return { ok: false, reason: "no longer an administrator of the organisation" };
  }
  const text = stripQuoted(mail.text).slice(0, 19_800);
  if (!text && !mail.attachments) return { ok: false, reason: "empty answer" };
  const note = mail.attachments
    ? `\n\n(${mail.attachments} attachment(s) not taken: please upload files on the ticket's page in the portal.)`
    : "";
  const [r] = await db.admin<{ r: { refused?: string; messageId?: string } }[]>`
    select platform.ticket_reply_by_mail(${token}, ${mail.from ?? ""}, ${(text || "…") + note}) as r`;
  const out = r?.r ?? {};
  return out.refused ? { ok: false, reason: `refused: ${out.refused}` } : { ok: true };
}

/** The mailbox of the saved settings, or null with why not. */
export async function openMailbox(s: AnswersRow, key: Buffer | null): Promise<Mailbox | string> {
  if (s.answersMode === "off") return "answers by email are off";
  if (s.answersMode === "maildir") return s.maildirPath ? maildirMailbox(s.maildirPath) : "no Maildir folder set";
  if (!key) return "MAIL_SETTINGS_KEY is missing";
  if (s.answersMode === "imap") {
    if (!s.imapHost || !s.imapPort || !s.imapUser || !s.imapPassword || !isMailSealed(s.imapPassword))
      return "the IMAP mailbox isn't complete";
    return imapMailbox({
      host: s.imapHost,
      port: s.imapPort,
      user: s.imapUser,
      password: openMail(key, s.imapPassword),
    });
  }
  if (
    !s.m365TenantId ||
    !s.m365ClientId ||
    !s.m365ClientSecret ||
    !isMailSealed(s.m365ClientSecret) ||
    !s.answersAddress
  )
    return "Microsoft 365 isn't complete";
  return graphMailbox({
    tenantId: s.m365TenantId,
    clientId: s.m365ClientId,
    clientSecret: openMail(key, s.m365ClientSecret),
    mailbox: s.answersAddress,
  });
}

/** One round: every mail read, put into its ticket or refused, and deleted. */
export async function inboundRound(
  db: Db,
  config: Config,
  log: (action: string, detail: Record<string, unknown>) => Promise<void>,
): Promise<{ taken: number; refused: number }> {
  const s = await readAnswers(db.core);
  if (!s || s.answersMode === "off") return { taken: 0, refused: 0 };
  const box = await openMailbox(s, config.mailKey);
  if (typeof box === "string") {
    await db.core`update mail_answers_state set checked_at = now(), error = ${box} where id`;
    return { taken: 0, refused: 0 };
  }
  let taken = 0;
  let refused = 0;
  try {
    const ids = (await box.list()).slice(0, 200);
    const done: string[] = [];
    for (const id of ids) {
      const m = await box.read(id, MAX_MAIL_BYTES);
      let out: Outcome;
      if (!m.raw) out = { ok: false, reason: m.size > MAX_MAIL_BYTES ? "larger than 25 MB" : "not readable" };
      else
        out = await receive(db, m.raw, s).catch((err: unknown) => ({
          ok: false,
          reason: `failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`,
        }));
      done.push(id);
      if (out.ok) taken += 1;
      else {
        refused += 1;
        await log("ticket_mail_refused", { reason: out.reason, size: m.size });
      }
    }
    await box.remove(done);
    await db.core`update mail_answers_state set checked_at = now(), error = null, taken = taken + ${taken}, refused = refused + ${refused} where id`;
  } catch (err) {
    await db.core`update mail_answers_state set checked_at = now(), error = ${err instanceof Error ? err.message.slice(0, 500) : String(err)} where id`;
  } finally {
    await box.close();
  }
  return { taken, refused };
}

export function startInbound(
  db: Db,
  config: Config,
  log: (action: string, detail: Record<string, unknown>) => Promise<void>,
  warn: (o: unknown, m?: string) => void,
): () => Promise<void> {
  let running: Promise<unknown> = Promise.resolve();
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    running = inboundRound(db, config, log).catch((err: unknown) =>
      warn({ err }, "answers by email: the round failed"),
    );
  };
  const timer = setInterval(tick, ROUND_MS);
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
}
