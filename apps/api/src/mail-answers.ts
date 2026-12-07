import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { isMailSealed, sealMail } from "./mail-send.js";
import { addressParts, type AnswersMode } from "./ticket-inbound.js";

/*
 * Mail → Answers (the console's ADR 0006): whether and how answers to tickets come back by email.
 * Off; a connected mailbox (IMAP with TLS, or Microsoft 365 through Graph with the sending app); or a
 * Maildir that a mail server on this machine delivers into. Reply addresses are plus addresses of one
 * address (support+<token>@domain); an answer counts only with DMARC passed in the Authentication-Results
 * of the configured authserv-id.
 */

const line = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .refine((s) => !/[\r\n]/.test(s), "one line");

export const AnswersSettings = z
  .object({
    mode: z.enum(["off", "imap", "m365", "maildir"]),
    address: z
      .string()
      .trim()
      .toLowerCase()
      .refine((a) => !!addressParts(a), "an address like support@academy.example.com")
      .nullable(),
    authservId: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9.-]{1,253}$/)
      .nullable(),
    imap: z
      .object({
        host: z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^([a-z0-9.-]{1,253}|\[[0-9a-f:.]{2,45}\])$/),
        port: z.number().int().min(1).max(65535),
        user: line(320),
        password: line(500).optional(),
      })
      .strict()
      .optional(),
    maildirPath: z
      .string()
      .trim()
      .regex(/^\/[A-Za-z0-9._/-]{1,500}$/)
      .refine((p) => !/(^|\/)\.\.(\/|$)/.test(p), "no ..")
      .nullable()
      .optional(),
  })
  .strict()
  .refine((b) => b.mode === "off" || !!b.address, {
    message: "answers need the address they come to",
    path: ["address"],
  })
  // Without the receiving server's authserv-id nobody can tell a forged sender: required, except for
  // Microsoft 365, where Exchange's own topmost header counts.
  .refine((b) => b.mode === "off" || b.mode === "m365" || !!b.authservId, {
    message: "answers need the authserv-id of the server that checks DMARC",
    path: ["authservId"],
  })
  .refine((b) => b.mode !== "maildir" || !!b.maildirPath, {
    message: "the Maildir's folder is missing",
    path: ["maildirPath"],
  });

interface Row {
  answersMode: AnswersMode;
  answersAddress: string | null;
  inboundAuthservId: string | null;
  imapHost: string | null;
  imapPort: number | null;
  imapUser: string | null;
  imapPassword: Buffer | null;
  maildirPath: string | null;
}

const NOTHING: Row = {
  answersMode: "off",
  answersAddress: null,
  inboundAuthservId: null,
  imapHost: null,
  imapPort: null,
  imapUser: null,
  imapPassword: null,
  maildirPath: null,
};
interface State {
  checkedAt: Date | null;
  taken: string;
  refused: string;
  error: string | null;
}
const NOT_CHECKED: State = { checkedAt: null, taken: "0", refused: "0", error: null };

/** What the Mail page shows of answers: never the password, only whether one is set. */
export async function answersView(sql: Sql) {
  const [r = NOTHING] = await sql<Row[]>`
    select answers_mode, answers_address, inbound_authserv_id, imap_host, imap_port, imap_user, imap_password, maildir_path from mail_settings`;
  const [st = NOT_CHECKED] = await sql<State[]>`
    select checked_at, taken::text, refused::text, error from mail_answers_state`;
  const parts = addressParts(r.answersAddress);
  return {
    mode: r.answersMode,
    address: r.answersAddress,
    // What a reply address looks like.
    example: parts ? `${parts.local}+…@${parts.domain}` : null,
    authservId: r.inboundAuthservId,
    imap: { host: r.imapHost, port: r.imapPort, user: r.imapUser, passwordSet: !!r.imapPassword },
    maildirPath: r.maildirPath,
    state: {
      checkedAt: st.checkedAt ? st.checkedAt.toISOString() : null,
      taken: Number(st.taken),
      refused: Number(st.refused),
      error: st.error,
    },
  };
}

type Answers = z.infer<typeof AnswersSettings>;

/**
 * The IMAP password to keep: a new one sealed; the saved one while the server and user stay; none for
 * another mailbox without one. Without new IMAP settings, the saved one.
 */
function imapPassword(body: Answers, saved: Row, key: Buffer | null): Buffer | null {
  if (!body.imap) return saved.imapPassword;
  if (body.imap.password) {
    if (!key) throw new AuthError(409, "no_mail_key", "the console can't seal the password (MAIL_SETTINGS_KEY)");
    return sealMail(key, body.imap.password);
  }
  const same = saved.imapHost === body.imap.host && saved.imapUser === body.imap.user;
  return same ? saved.imapPassword : null;
}

async function saveAnswers(sql: Sql, body: Answers, saved: Row, password: Buffer | null, staffId: string) {
  const imap = body.imap ?? { host: saved.imapHost, port: saved.imapPort, user: saved.imapUser };
  const maildirPath = body.maildirPath === undefined ? saved.maildirPath : body.maildirPath;
  await sql`
    update mail_settings set answers_mode = ${body.mode}, answers_address = ${body.address}, inbound_authserv_id = ${body.authservId},
      imap_host = ${imap.host}, imap_port = ${imap.port}, imap_user = ${imap.user},
      imap_password = ${password}, maildir_path = ${maildirPath}, updated_by = ${staffId}, updated_at = now()
    where id`;
}

/** What the log keeps of a save: never the password. */
const savedDetail = (body: Answers) => ({
  mode: body.mode,
  address: body.address,
  authservId: body.authservId,
  imapHost: body.imap ? body.imap.host : null,
  maildirPath: body.maildirPath ?? null,
  passwordChanged: !!body.imap?.password,
});

export function answersRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  app.put("/api/mail/answers", { preHandler: guard("mail", "write") }, async (req) => {
    const body = AnswersSettings.parse(req.body);
    const staffId = req.staff?.id;
    if (!staffId) throw new AuthError(401, "not_signed_in", "sign in first");
    const [saved] = await sql<
      Row[]
    >`select imap_host, imap_port, imap_user, imap_password, maildir_path from mail_settings`;
    if (!saved) throw new AuthError(409, "mail_not_set", "save how the platform sends first (Sending)");
    const password = imapPassword(body, saved, config.mailKey);
    if (body.mode === "imap" && !(body.imap && password && isMailSealed(password))) {
      throw new AuthError(400, "imap_required", "the IMAP mailbox's server, user and password are missing");
    }
    await saveAnswers(sql, body, saved, password, staffId);
    await auth.audit(staffId, "mail_answers_saved", savedDetail(body), req.ip);
    return { answers: await answersView(sql) };
  });
}
