/** Registers staff passkeys and verifies their separate challenges for sign-in, a second factor or confirmation. */
import { createHash, randomBytes } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { z } from "zod";
import { AuthError } from "./auth-error.js";
import type { Config } from "./config.js";
import type { Sql } from "./db.js";

const CHALLENGE_MS = 5 * 60_000;
/** At most this many passkeys per team member. */
export const MAX_PASSKEYS = 10;

export type Purpose = "register" | "second-step" | "sign-in" | "confirm";

export interface PasskeyRow {
  id: string;
  staffId: string;
  credentialId: string;
  publicKey: Buffer;
  counter: string;
  transports: string[];
  name: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

/** A passkey as the pages see it: never its key. */
export const passkeyView = (r: Pick<PasskeyRow, "id" | "name" | "createdAt" | "lastUsedAt">) => ({
  id: r.id,
  name: r.name,
  createdAt: r.createdAt.toISOString(),
  lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
});

/** The browser's answer to a passkey prompt, as the pages send it on. */
export const PasskeyAnswer = z.object({
  challengeId: z.string().min(20).max(100),
  response: z.object({ id: z.string().min(1).max(1400) }).loose(),
});
export const PasskeyName = z.string().trim().min(1).max(100);

const hash = (id: string) => createHash("sha256").update(id).digest();
export const failed = () => new AuthError(400, "passkey_failed", "the passkey could not be checked; try again");
const expired = () => new AuthError(400, "passkey_expired", "the passkey prompt took too long; try again");
export const unknown = () =>
  new AuthError(
    400,
    "passkey_unknown",
    "this passkey isn't registered in the console; sign in with your password and add it under Account",
  );

/**
 * WebAuthn passkeys of the platform team, as in the portal (ADR 0225 there; @simplewebauthn, same
 * versions) but the console's own: the relying party is the console's host and its only origin is
 * the console's address (ADMIN_ORIGIN). User verification (fingerprint, face, device PIN) is always
 * required. Challenges live five minutes in admin.passkey_challenges and are used once; the
 * authenticator's counter must rise wherever it counts (the library refuses a regression).
 */
export class Passkeys {
  readonly rpId: string;
  readonly origin: string;

  constructor(
    private readonly sql: Sql,
    config: Config,
    private readonly rpName = "Academy admin",
  ) {
    this.origin = config.origin;
    this.rpId = new URL(config.origin).hostname;
  }

  async count(staffId: string): Promise<number> {
    const [row] = await this.sql<
      { n: number }[]
    >`select count(*)::int as n from admin.passkeys where staff_id = ${staffId}`;
    return row!.n;
  }

  private async remember(purpose: Purpose, staffId: string | null, challenge: string): Promise<string> {
    const id = randomBytes(24).toString("base64url");
    await this.sql`delete from admin.passkey_challenges where expires_at < now()`;
    await this.sql`insert into admin.passkey_challenges (id_hash, purpose, staff_id, challenge, expires_at)
      values (${hash(id)}, ${purpose}, ${staffId}, ${challenge}, ${new Date(Date.now() + CHALLENGE_MS)})`;
    return id;
  }

  /** The challenge, once: a second answer with the same id finds nothing. */
  private async take(id: string, purpose: Purpose, staffId: string | null): Promise<string> {
    const [row] = await this.sql<{ challenge: string; staffId: string | null; expiresAt: Date }[]>`
      delete from admin.passkey_challenges where id_hash = ${hash(id)} and purpose = ${purpose} returning challenge, staff_id, expires_at`;
    if (!row || row.expiresAt.getTime() < Date.now()) throw expired();
    if (row.staffId !== staffId) throw failed();
    return row.challenge;
  }

  /** Options for adding a passkey: a discoverable credential (so it can sign in alone), verified user. */
  async registrationOptions(staff: { id: string; email: string; name: string }) {
    const existing = await this.sql<{ credentialId: string; transports: string[] }[]>`
      select credential_id, transports from admin.passkeys where staff_id = ${staff.id}`;
    const options = await generateRegistrationOptions({
      rpName: this.rpName,
      rpID: this.rpId,
      userName: staff.email,
      userDisplayName: staff.name,
      userID: new TextEncoder().encode(staff.id),
      attestationType: "none",
      // The same authenticator can't be added twice.
      excludeCredentials: existing.map((c) => ({
        id: c.credentialId,
        transports: c.transports as AuthenticatorTransport[],
      })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    return { challengeId: await this.remember("register", staff.id, options.challenge), options };
  }

  /** Checks a new passkey and stores it under its name. */
  async register(staffId: string, challengeId: string, response: unknown, name: string): Promise<PasskeyRow> {
    const challenge = await this.take(challengeId, "register", staffId);
    let info;
    try {
      const result = await verifyRegistrationResponse({
        response: response as RegistrationResponseJSON,
        expectedChallenge: challenge,
        expectedOrigin: this.origin,
        expectedRPID: this.rpId,
        requireUserVerification: true,
      });
      if (!result.verified) throw failed();
      info = result.registrationInfo;
    } catch {
      throw failed();
    }
    const { credential } = info;
    const [row] = await this.sql<PasskeyRow[]>`
      insert into admin.passkeys (staff_id, credential_id, public_key, counter, transports, name)
      values (${staffId}, ${credential.id}, ${Buffer.from(credential.publicKey)}, ${credential.counter}, ${credential.transports ?? []}, ${name})
      on conflict (credential_id) do nothing returning *`;
    if (!row) throw new AuthError(409, "passkey_exists", "this passkey is registered already");
    return row;
  }

  /**
   * Options for using a passkey: the person's own (the second step, confirming again), or for a
   * passwordless sign-in any of the console's (the browser offers the discoverable ones it holds).
   */
  async assertionOptions(purpose: Exclude<Purpose, "register">, staffId: string | null) {
    const own = staffId
      ? await this.sql<
          { credentialId: string; transports: string[] }[]
        >`select credential_id, transports from admin.passkeys where staff_id = ${staffId}`
      : [];
    if (staffId && !own.length) throw new AuthError(400, "no_passkey", "you have no passkey in the console yet");
    const options = await generateAuthenticationOptions({
      rpID: this.rpId,
      userVerification: "required",
      ...(staffId
        ? {
            allowCredentials: own.map((c) => ({
              id: c.credentialId,
              transports: c.transports as AuthenticatorTransport[],
            })),
          }
        : {}),
    });
    return { challengeId: await this.remember(purpose, staffId, options.challenge), options };
  }

  /** The passkey an answer names, before it is checked (to count a failed sign-in against its owner). */
  async find(response: unknown): Promise<PasskeyRow | null> {
    const id = (response as { id?: unknown }).id;
    if (typeof id !== "string") return null;
    const [row] = await this.sql<PasskeyRow[]>`select * from admin.passkeys where credential_id = ${id}`;
    return row ?? null;
  }

  /**
   * Checks an answer to a prompt against `row` (from find): challenge, origin, relying party, user
   * verification, signature, counter, and that it belongs to `staffId` (null: the passwordless sign-in,
   * whose challenge belongs to nobody yet). Raises the stored counter.
   */
  async verify(
    purpose: Exclude<Purpose, "register">,
    challengeId: string,
    response: unknown,
    row: PasskeyRow | null,
    staffId: string | null,
  ): Promise<PasskeyRow> {
    const challenge = await this.take(challengeId, purpose, staffId);
    if (!row) throw unknown();
    if (staffId && row.staffId !== staffId) throw failed();
    const answer = response as AuthenticationResponseJSON;
    // A discoverable passkey names its person too: it must be the passkey's.
    const handle = answer.response?.userHandle;
    if (handle && Buffer.from(handle, "base64url").toString("utf8") !== row.staffId) throw failed();
    let result;
    try {
      result = await verifyAuthenticationResponse({
        response: answer,
        expectedChallenge: challenge,
        expectedOrigin: this.origin,
        expectedRPID: this.rpId,
        credential: {
          id: row.credentialId,
          publicKey: new Uint8Array(row.publicKey),
          counter: Number(row.counter),
          transports: row.transports as AuthenticatorTransport[],
        },
        requireUserVerification: true,
      });
    } catch {
      throw failed();
    }
    if (!result.verified) throw failed();
    await this
      .sql`update admin.passkeys set counter = ${result.authenticationInfo.newCounter}, last_used_at = now() where id = ${row.id}`;
    return row;
  }

  /** Removes all of a team member's passkeys (disabled, sign-in reset); returns how many. */
  async removeAllOf(staffId: string): Promise<number> {
    const rows = await this.sql`delete from admin.passkeys where staff_id = ${staffId} returning id`;
    return rows.length;
  }
}
