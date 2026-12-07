/**
 * Two things the console writes that the portal reads back, made exactly as the portal makes them
 * (its compliance/audit.ts and crypto/kms.ts): an organisation's audit trail is a hash chain the
 * portal verifies, and secrets both use (the platform's provider keys, the mail provider's password,
 * the Slack app's secrets, the proxies' addresses, platform messages) are sealed with the console's
 * own key, CONSOLE_KMS_KEY (the portal's ADR 0442), never with the portal's master key. Change
 * neither without changing the portal the same way.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { Sql } from "./db.js";
import type { Staff } from "./auth.js";

const GENESIS = "0".repeat(64);

/** Canonical JSON (sorted keys) so the hash does not depend on key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Whose audit trail an entry goes into, and the platform team's member who acted. */
export interface OrgAuditTrail {
  tenantId: string;
  staff: Staff;
}

/**
 * An entry in the organisation's audit trail for something the platform team did to it, as
 * `operator.<action>`. The console's people are no portal users: no actor id, the operator's email
 * in the details, like the portal's own operator entries.
 */
export async function orgAudit(
  sql: Sql,
  trail: OrgAuditTrail,
  action: string,
  target: string,
  details: Record<string, unknown> = {},
): Promise<void> {
  const { tenantId, staff } = trail;
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('audit:' || ${tenantId}))`;
    const [last] = await tx<
      { seq: string; hash: string }[]
    >`select seq, hash from audit_log where tenant_id = ${tenantId} order by seq desc limit 1`;
    const entry = {
      seq: last ? Number(last.seq) + 1 : 1,
      actorId: null,
      action: `operator.${action}`,
      target,
      details: { operator: staff.email, ...details },
      createdAt: new Date().toISOString(),
      prevHash: last?.hash ?? GENESIS,
    };
    const hash = createHash("sha256")
      .update(canonical({ tenantId, ...entry }))
      .digest("hex");
    await tx`insert into audit_log (tenant_id, seq, actor_id, action, target, details, created_at, prev_hash, hash)
      values (${tenantId}, ${entry.seq}, null, ${entry.action}, ${entry.target}, ${tx.json(entry.details as never)}, ${entry.createdAt}, ${entry.prevHash}, ${hash})`;
  });
}

/** What starts a value sealed with the console's key (the portal's crypto/kms.ts CONSOLE_PREFIX). */
const PREFIX = Buffer.from("CK1");
const AAD = "console-secret";

/** Thrown for a value the console's key doesn't open: sealed with the console's own key (portal ADR 0442), or elsewhere. */
export class SealedElsewhereError extends Error {}

/** Whether a value is sealed with the console's key (it may still be under another one with that prefix). */
export const isConsoleSealed = (sealed: Buffer) =>
  sealed.length > PREFIX.length + 28 && sealed.subarray(0, PREFIX.length).equals(PREFIX);

/**
 * AES-256-GCM with the console's own key (CONSOLE_KMS_KEY, the portal's ADR 0442), AAD
 * "console-secret": `CK1` | iv(12) | tag(16) | ciphertext, as the portal's kms.sealConsoleSecret.
 */
export function sealSecret(consoleKey: Buffer, secret: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", consoleKey, iv);
  cipher.setAAD(Buffer.from(AAD));
  const body = Buffer.concat([cipher.update(Buffer.from(secret, "utf8")), cipher.final()]);
  return Buffer.concat([PREFIX, iv, cipher.getAuthTag(), body]);
}

/**
 * Opens what sealSecret (or the portal's kms.sealConsoleSecret) sealed. A value sealed with the
 * portal's master key (an older release's, not yet moved by the portal's `console-keys rekey`) is
 * refused: the console never holds that key.
 */
export function openSecret(consoleKey: Buffer, sealed: Buffer): string {
  if (!isConsoleSealed(sealed))
    throw new SealedElsewhereError("sealed with the console's own key (portal ADR 0442), not the console's");
  try {
    const decipher = createDecipheriv("aes-256-gcm", consoleKey, sealed.subarray(PREFIX.length, PREFIX.length + 12), {
      authTagLength: 16,
    });
    decipher.setAAD(Buffer.from(AAD));
    decipher.setAuthTag(sealed.subarray(PREFIX.length + 12, PREFIX.length + 28));
    return Buffer.concat([decipher.update(sealed.subarray(PREFIX.length + 28)), decipher.final()]).toString("utf8");
  } catch {
    throw new SealedElsewhereError("not sealed with this console's key");
  }
}
