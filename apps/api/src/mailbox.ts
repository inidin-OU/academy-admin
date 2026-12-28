/** Maildir, IMAP and Microsoft Graph adapters for incoming ticket replies. */
import { readdir, readFile, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { ignoreCancelFailure, reportFailure, unreadBody, warnIgnored } from "./ignored.js";

/*
 * Where answers to tickets arrive (the console's ADR 0006), each read the same way: list what is
 * there, read one message (at most `maxBytes`, else only its size), delete it afterwards.
 *   imap     a connected mailbox over IMAP with TLS (imapflow, imap.ts);
 *   m365     a Microsoft 365 mailbox through Microsoft Graph (the app of the sending settings, with
 *            Mail.ReadWrite), since Exchange Online has no IMAP with a password;
 *   maildir  a folder the mail server on this machine delivers into (new/ and cur/ of a Maildir).
 */

/** Raw mail, or a size greater than the budget when the adapter stopped reading early. */
export interface Fetched {
  id: string;
  size: number;
  raw: Buffer | null;
}

/** The operations used during an inbound ticket-mail polling round. */
export interface Mailbox {
  list(): Promise<string[]>;
  read(id: string, maxBytes: number): Promise<Fetched>;
  remove(ids: string[]): Promise<void>;
  close(): Promise<void>;
}

/** The IMAP mailbox (imapflow, behind this interface): imap.ts. */
export { imapMailbox } from "./imap.js";

/** Only plain file names of a Maildir (no folders, no dots in front, nothing to climb out with). */
const MAILDIR_NAME = /^[A-Za-z0-9][A-Za-z0-9.,:=_-]{0,250}$/;

/** Read mail delivered to the configured Maildir by the local mail server. */
export function maildirMailbox(dir: string): Mailbox {
  const where = (id: string) => {
    const [box, name] = id.split("/", 2) as [string, string];
    if ((box !== "new" && box !== "cur") || !name || !MAILDIR_NAME.test(name))
      throw new Error("not a message of the Maildir");
    return join(dir, box, name);
  };
  return {
    async list() {
      const out: string[] = [];
      for (const box of ["new", "cur"]) {
        const names = await readdir(join(dir, box)).catch(
          warnIgnored("mail.answers-folder", "a Maildir folder that can't be read gives no mails", [] as string[]),
        );
        out.push(...names.filter((n) => MAILDIR_NAME.test(n)).map((n) => `${box}/${n}`));
      }
      return out;
    },
    async read(id, maxBytes) {
      const file = where(id);
      const st = await stat(file);
      if (!st.isFile()) return { id, size: 0, raw: null };
      return { id, size: st.size, raw: st.size > maxBytes ? null : await readFile(file) };
    },
    async remove(ids) {
      for (const id of ids)
        await unlink(where(id)).catch(
          warnIgnored("mail.answers-file", "a read mail that can't be deleted from the Maildir is read again"),
        );
    },
    close: async () => undefined,
  };
}

/** Microsoft Graph credentials and the receiving mailbox configured by the operator. */
export interface GraphLogin {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  mailbox: string;
  loginUrl?: string;
  graphUrl?: string;
}

/** Read the raw MIME stream only up to the import budget. Transport errors propagate for retry. */
async function graphMessage(id: string, response: Response, maxBytes: number): Promise<Fetched> {
  const declared = Number(response.headers.get("content-length"));
  if (!response.ok || declared > maxBytes || !response.body) {
    await response.body?.cancel().catch(ignoreCancelFailure);
    return { id, size: response.ok && declared > maxBytes ? declared : 0, raw: null };
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { id, size, raw: Buffer.concat(chunks, size) };
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(ignoreCancelFailure);
        return { id, size, raw: null };
      }
      if (value.byteLength) chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
}

/** Open a Graph connection scoped to the configured inbox using an application credential. */
export async function graphMailbox(g: GraphLogin, fetcher: typeof fetch = fetch): Promise<Mailbox> {
  const login = (g.loginUrl ?? "https://login.microsoftonline.com").replace(/\/$/, "");
  const graph = (g.graphUrl ?? "https://graph.microsoft.com").replace(/\/$/, "");
  const res = await fetcher(`${login}/${encodeURIComponent(g.tenantId)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: g.clientId,
      client_secret: g.clientSecret,
      scope: `${graph}/.default`,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const tok = (await res.json().catch(unreadBody("mail.m365", {}))) as {
    access_token?: string;
    error_description?: string;
  };
  if (!res.ok || !tok.access_token)
    throw new Error(
      `Microsoft 365 sign-in failed (${res.status}): ${tok.error_description?.split("\r\n")[0] ?? "no token"}`,
    );
  const auth = { authorization: `Bearer ${tok.access_token}` };
  const box = `${graph}/v1.0/users/${encodeURIComponent(g.mailbox)}/mailFolders/inbox/messages`;
  return {
    async list() {
      const r = await fetcher(`${box}?$select=id&$top=50&$orderby=receivedDateTime`, {
        headers: auth,
        signal: AbortSignal.timeout(15_000),
      });
      if (!r.ok) throw new Error(`Microsoft 365 mailbox not readable (${r.status})`);
      const body = (await r.json()) as { value?: { id: string }[] };
      return (body.value ?? []).map((m) => m.id).filter((id) => /^[A-Za-z0-9=_-]{1,512}$/.test(id));
    },
    async read(id, maxBytes) {
      const r = await fetcher(`${box}/${encodeURIComponent(id)}/$value`, {
        headers: auth,
        signal: AbortSignal.timeout(30_000),
      });
      return graphMessage(id, r, maxBytes);
    },
    async remove(ids) {
      // A mail left in the box is read again next round: an error event (ADR 0049), the other mails still go.
      for (const id of ids) {
        const res = await fetcher(`${box}/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: auth,
          signal: AbortSignal.timeout(15_000),
        }).catch((err: unknown) => err);
        if (res instanceof Response && (res.ok || res.status === 404)) continue;
        await (res instanceof Response ? res.body?.cancel().catch(ignoreCancelFailure) : undefined);
        reportFailure(
          "mail.answers-remove",
          "a read mail couldn't be deleted from the Microsoft 365 mailbox: it is read again next round",
          res instanceof Response ? new Error(`Microsoft 365 answered ${res.status}`) : res,
        );
      }
    },
    close: async () => undefined,
  };
}
