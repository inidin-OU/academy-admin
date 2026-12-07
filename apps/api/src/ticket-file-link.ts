import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

/*
 * A ticket's attachment, opened from the console (its ADR 0004): the file stays in the portal's
 * encrypted object store; the console signs a link that lives a few minutes, and the portal serves
 * it after checking the signature (its route GET /v1/ticket-files/:id). The key is derived from the
 * key both have, CONSOLE_KMS_KEY, for this purpose only (HKDF-SHA256, info "ticket-file-link").
 */

export const FILE_LINK_SECONDS = 300;

const linkKey = (consoleKey: Buffer) =>
  Buffer.from(hkdfSync("sha256", consoleKey, Buffer.alloc(0), "ticket-file-link", 32));

/** The signature of a file id and an expiry (seconds since 1970), base64url. */
export function signFile(consoleKey: Buffer, fileId: string, exp: number): string {
  return createHmac("sha256", linkKey(consoleKey)).update(`${fileId}.${exp}`).digest("base64url");
}

/** Whether a link is the console's and still valid. */
export function fileLinkValid(consoleKey: Buffer, fileId: string, exp: number, sig: string, now = Date.now()): boolean {
  if (!Number.isInteger(exp) || exp * 1000 < now || exp * 1000 > now + (FILE_LINK_SECONDS + 60) * 1000) return false;
  const want = Buffer.from(signFile(consoleKey, fileId, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The link for the portal's API (PORTAL_API_URL). */
export function fileLink(consoleKey: Buffer, portalApiUrl: string, fileId: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + FILE_LINK_SECONDS;
  return `${portalApiUrl}/v1/ticket-files/${encodeURIComponent(fileId)}?exp=${exp}&sig=${signFile(consoleKey, fileId, exp)}`;
}
