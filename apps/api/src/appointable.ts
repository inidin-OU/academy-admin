import { AuthError } from "./auth.js";
import type { Sql } from "./db.js";

/**
 * A platform account the console may appoint to a platform-wide role in the portal: a community
 * moderator, a Creative Space trainer, a lab reference author (the portal's ADR 0450). It must have a
 * second step (an authenticator app or a passkey), as the platform team's portal accounts had to; the
 * portal checks it again whenever the role is used. The console asks the portal's own function, since
 * its core role never reads passkeys.
 */
export async function appointable(sql: Sql, email: string): Promise<{ id: string }> {
  const [acc] = await sql<{ id: string; secondStep: boolean }[]>`
    select id, console_account_has_second_step(id) as second_step from accounts where email = ${email} and tenant_id is null`;
  if (!acc) throw new AuthError(404, "no_platform_account", "no platform account has this email");
  if (!acc.secondStep)
    throw new AuthError(
      409,
      "second_step_missing",
      "this account has no second step (authenticator app or passkey) yet: the role needs one",
    );
  return { id: acc.id };
}
