/** Console settings, trainer appointments and removal of trainer memberships for platform Creative Space. */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { appointable } from "./appointable.js";
import { guard } from "./guard.js";

export const CreativeSwitch = z.object({ enabled: z.boolean() });
export const Trainer = z.object({
  email: z
    .email()
    .max(320)
    .transform((s) => s.toLowerCase()),
});
const Id = z.object({ id: z.uuid() });

/**
 * The platform's Creative Space (the portal's ADR 0098, 0450): its switch and its trainers, the
 * platform accounts that may open class rooms there. The console writes both rows itself
 * (`creative_settings` key `platform`, `creative_trainers`); the portal reads them on every request.
 * An organisation's Creative Space stays with its administrators in the portal.
 */
export function creativeRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("creative", "read") };
  const write = { preHandler: guard("creative", "write") };

  const view = async () => {
    const [s] = await sql<{ enabled: boolean }[]>`select enabled from creative_settings where scope_key = 'platform'`;
    const trainers = await sql<{ accountId: string; name: string; email: string; since: Date }[]>`
      select a.id as account_id, a.name, a.email, t.created_at as since from creative_trainers t join accounts a on a.id = t.account_id order by a.name, a.email`;
    return { enabled: s?.enabled ?? false, trainers: trainers.map((t) => ({ ...t, since: t.since.toISOString() })) };
  };

  app.get("/api/creative", read, view);

  app.put("/api/creative/enabled", write, async (req) => {
    const { enabled } = CreativeSwitch.parse(req.body);
    await sql`insert into creative_settings (scope_key, tenant_id, enabled) values ('platform', null, ${enabled})
      on conflict (scope_key) do update set enabled = excluded.enabled, updated_at = now()`;
    await auth.audit(req.staff!.id, "creative_switched", { enabled }, req.ip);
    return view();
  });

  app.post("/api/creative/trainers", write, async (req) => {
    const { email } = Trainer.parse(req.body);
    const acc = await appointable(sql, email);
    await sql`insert into creative_trainers (account_id, assigned_by) values (${acc.id}, null) on conflict do nothing`;
    await auth.audit(req.staff!.id, "creative_trainer_added", { id: acc.id }, req.ip);
    return view();
  });

  /** Takes the designation away, and with it every trainer membership it gave (as the portal did). */
  app.delete<{ Params: { id: string } }>("/api/creative/trainers/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    await sql.begin(async (tx) => {
      // Older accounts may be organisation-scoped. Their erasure starts at the organisation.
      await tx`select t.id from tenants t join accounts a on a.tenant_id = t.id where a.id = ${id} for key share of t`;
      // Account erasure takes the trainer row before memberships as well (portal ADR 0315).
      await tx`delete from creative_trainers where account_id = ${id}`;
      await tx`update creative_members set status = 'revoked', role = 'student', updated_at = now() where account_id = ${id} and role = 'trainer'`;
    });
    await auth.audit(req.staff!.id, "creative_trainer_removed", { id }, req.ip);
    return view();
  });
}
