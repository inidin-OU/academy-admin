/** The switch for an organisation's own lab images, set by the platform's team. */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { orgAudit } from "./org-audit.js";

/**
 * Whether an organisation's administrators build their own lab images, for its own lab nodes (the
 * portal's ADR 0493 K5): the console allows it per organisation (tenants.lab_images_allowed, the
 * portal's migration 0516); the portal's builder is there only while it is.
 */
export function organisationLabImageRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  app.put<{ Params: { id: string } }>(
    "/api/organisations/:id/lab-images",
    { preHandler: guard("organisations.labImages", "write") },
    async (req) => {
      if (!req.staff) throw new AuthError(401, "unauthenticated", "sign in first");
      const { id } = z.object({ id: z.uuid() }).parse(req.params);
      const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
      const [column] = await sql`
        select 1 from information_schema.columns where table_name = 'tenants' and column_name = 'lab_images_allowed'`;
      if (!column) throw new AuthError(409, "portal_outdated", "the portal's migration 0516 isn't there yet");
      const rows = await sql`update tenants set lab_images_allowed = ${enabled} where id = ${id} returning id`;
      if (!rows.length) throw new AuthError(404, "not_found", "no such organisation");
      await orgAudit(
        sql,
        { tenantId: id, staff: req.staff },
        enabled ? "lab_images_enabled" : "lab_images_disabled",
        `tenant:${id}`,
      );
      await auth.audit(req.staff.id, "organisation_lab_images", { id, enabled }, req.ip);
      return { ok: true };
    },
  );
}
