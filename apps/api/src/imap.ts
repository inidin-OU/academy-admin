// The IMAP mailbox of the console's answers by email (ADR 0006), over TLS 1.3 with the post-quantum hybrid first.
import { ImapFlow } from "imapflow";
import type { Mailbox } from "./mailbox.js";
import { thirdPartyTls } from "./pq-tls.js";

/*
 * The IMAP mailbox of the console's answers by email (its ADR 0006), through imapflow (no IMAP
 * client of our own). TLS 1.3 from the first byte only (port 993; ADR 0030, the post-quantum hybrid first), the
 * certificate checked; INBOX only. A message is read whole only when it is not larger than
 * `maxBytes`, else only its size is known. Behind the Mailbox of mailbox.ts, so the source stays
 * swappable.
 */

export interface ImapLogin {
  host: string;
  port: number;
  user: string;
  password: string;
}

/** The largest IMAP answer taken at all: the 25 MB of an answer and room for the response around it. */
const MAX_LITERAL = 26 * 1024 * 1024;

/** Logs in to the IMAP server with these settings and gives its INBOX as a Mailbox; throws when it can't. */
export async function imapMailbox(login: ImapLogin): Promise<Mailbox> {
  const client = new ImapFlow({
    host: login.host,
    port: login.port,
    secure: true,
    servername: login.host,
    tls: thirdPartyTls({ rejectUnauthorized: true }),
    auth: { user: login.user, pass: login.password },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 30_000,
    greetingTimeout: 30_000,
    socketTimeout: 60_000,
    maxLiteralSize: MAX_LITERAL,
    maxResponseSize: MAX_LITERAL + 1024 * 1024,
  });
  // A socket failure after a command (or after logout) comes as an event: without a listener it would end the
  // console. The command that was waiting rejects with it all the same.
  client.on("error", () => undefined);
  await client.connect();
  const lock = await client.getMailboxLock("INBOX").catch(async (err: unknown) => {
    await client.logout().catch(() => client.close());
    throw err;
  });
  return {
    async list() {
      const uids = await client.search({ all: true }, { uid: true });
      return (uids || []).map(String);
    },
    async read(id, maxBytes) {
      const head = await client.fetchOne(id, { uid: true, size: true }, { uid: true });
      if (!head || typeof head.size !== "number") return { id, size: 0, raw: null };
      if (head.size > maxBytes) return { id, size: head.size, raw: null };
      const whole = await client.fetchOne(id, { source: true }, { uid: true });
      return { id, size: head.size, raw: whole ? (whole.source ?? null) : null };
    },
    async remove(ids) {
      if (ids.length) await client.messageDelete(ids.join(","), { uid: true });
    },
    async close() {
      lock.release();
      await client.logout().catch(() => client.close());
    },
  };
}
