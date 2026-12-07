import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { MAX_PASSKEYS, PasskeyAnswer, PasskeyName, passkeyView, type PasskeyRow } from "./passkeys.js";
import { isIanaZone } from "./time/platform-zone.js";

const Confirm = z.object({ password: z.string().max(500), code: z.string().max(12) });
const NewPasskey = PasskeyAnswer.extend({ name: PasskeyName });
const Rename = z.object({ name: PasskeyName });
/** The zone a member chose (an IANA name Node knows, ADR 0021 addendum Z7), or null for their device's. */
export const StaffZone = z.object({
  timeZone: z.string().trim().max(64).refine(isIanaZone, "a time zone such as Europe/Paris").nullable(),
});

/** The zone the member chose, or null (automatic: their device's). */
export async function staffZone(sql: Db["admin"], staffId: string): Promise<string | null> {
  const [row] = await sql<{ timeZone: string | null }[]>`select time_zone from admin.staff where id = ${staffId}`;
  return row?.timeZone ?? null;
}

/**
 * Each team member's own account: their passkeys. Adding one needs a second step in the last ten
 * minutes (at sign-in, or confirming again with password and code or an existing passkey), and only
 * from a page's session, never through an MCP token. Every passkey added, renamed or removed goes to
 * the console's log, where admins see it on the Team page (the console sends no mail). And the zone they see dates
 * and times in (ADR 0021 addendum Z7): each member sets only their own.
 */
export function accountRoutes(app: FastifyInstance, db: Db, config: Config) {
  // Only the console's own schema here.
  const sql = db.admin;
  const auth = new Auth(db.admin, config);
  const passkeys = auth.passkeys;
  // Everyone in the team reads the overview: the same guard opens these routes to each of them.
  const anyone = { preHandler: guard("overview", "read") };

  const mine = (staffId: string) =>
    sql<PasskeyRow[]>`select * from admin.passkeys where staff_id = ${staffId} order by created_at`;

  app.get("/api/account", anyone, async (req) => {
    const me = req.staff!;
    const fresh = await auth.freshUntil(req.sessionToken);
    return {
      staff: me,
      timeZone: await staffZone(sql, me.id),
      passkeys: (await mine(me.id)).map(passkeyView),
      maxPasskeys: MAX_PASSKEYS,
      freshUntil: fresh?.toISOString() ?? null,
      rpId: passkeys.rpId,
    };
  });

  // The member's own zone; null goes back to automatic (the device's).
  app.put("/api/account/time-zone", anyone, async (req) => {
    const { timeZone } = StaffZone.parse(req.body);
    const me = req.staff!;
    await sql`update admin.staff set time_zone = ${timeZone} where id = ${me.id}`;
    await auth.audit(me.id, "time_zone_set", { timeZone }, req.ip);
    return { timeZone };
  });

  // Confirming again: the password and the authenticator's code, or one of the person's passkeys.
  app.post("/api/account/confirm", anyone, async (req) => {
    const body = Confirm.parse(req.body);
    const until = await auth.confirm(req.sessionToken, req.staff!.id, body.password, body.code, req.ip);
    return { freshUntil: until.toISOString() };
  });
  app.post("/api/account/confirm/passkey-options", anyone, async (req) => {
    if (!req.sessionToken)
      throw new AuthError(403, "fresh_step_required", "only a signed-in session in the console's pages can confirm");
    return auth.confirmOptions(req.staff!.id);
  });
  app.post("/api/account/confirm/passkey", anyone, async (req) => {
    const body = PasskeyAnswer.parse(req.body);
    const until = await auth.confirmPasskey(req.sessionToken, req.staff!.id, body.challengeId, body.response, req.ip);
    return { freshUntil: until.toISOString() };
  });

  app.post("/api/account/passkeys/options", anyone, async (req) => {
    const me = req.staff!;
    await auth.requireFresh(req.sessionToken);
    if ((await passkeys.count(me.id)) >= MAX_PASSKEYS)
      throw new AuthError(409, "too_many_passkeys", `at most ${MAX_PASSKEYS} passkeys: remove one first`);
    return passkeys.registrationOptions(me);
  });

  app.post("/api/account/passkeys", anyone, async (req) => {
    const me = req.staff!;
    const body = NewPasskey.parse(req.body);
    await auth.requireFresh(req.sessionToken);
    if ((await passkeys.count(me.id)) >= MAX_PASSKEYS)
      throw new AuthError(409, "too_many_passkeys", `at most ${MAX_PASSKEYS} passkeys: remove one first`);
    const row = await passkeys.register(me.id, body.challengeId, body.response, body.name);
    await auth.audit(me.id, "passkey_added", { id: row.id, name: row.name }, req.ip);
    return { passkey: passkeyView(row) };
  });

  app.patch<{ Params: { id: string } }>("/api/account/passkeys/:id", anyone, async (req) => {
    const me = req.staff!;
    const id = z.uuid().parse(req.params.id);
    const { name } = Rename.parse(req.body);
    const [row] = await sql<
      PasskeyRow[]
    >`update admin.passkeys set name = ${name} where id = ${id} and staff_id = ${me.id} returning *`;
    if (!row) throw new AuthError(404, "not_found", "no such passkey");
    await auth.audit(me.id, "passkey_renamed", { id, name }, req.ip);
    return { passkey: passkeyView(row) };
  });

  app.post<{ Params: { id: string } }>("/api/account/passkeys/:id/remove", anyone, async (req) => {
    const me = req.staff!;
    const id = z.uuid().parse(req.params.id);
    const [row] = await sql<
      { name: string }[]
    >`delete from admin.passkeys where id = ${id} and staff_id = ${me.id} returning name`;
    if (!row) throw new AuthError(404, "not_found", "no such passkey");
    await auth.audit(me.id, "passkey_removed", { id, name: row.name }, req.ip);
    return { ok: true };
  });
}
