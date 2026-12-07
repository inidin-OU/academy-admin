import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { FILE_LINK_SECONDS, fileLink } from "./ticket-file-link.js";

const Params = z.object({ id: z.uuid(), fileId: z.uuid() });

/**
 * An attachment of a platform ticket: a link the console signs, valid for five minutes, which the
 * portal serves from its encrypted store (ticket-file-link.ts, ADR 0004). Every link given out is in
 * the log.
 */
export function ticketFileRoute(app: FastifyInstance, db: Db, config: Config) {
  const auth = new Auth(db.admin, config);
  app.get<{ Params: { id: string; fileId: string } }>(
    "/api/tickets/:id/files/:fileId",
    { preHandler: guard("tickets", "read") },
    async (req) => {
      const { id, fileId } = Params.parse(req.params);
      const [f] = await db.core<{ id: string; ticketId: string; number: string }[]>`
        select f.id, t.id as ticket_id, t.number from support_ticket_files f join support_tickets t on t.id = f.ticket_id
        where f.id = ${fileId} and t.id = ${id} and t.queue = 'platform'`;
      if (!f) throw new AuthError(404, "not_found", "no such file");
      if (!config.consoleKey || !config.portalApiUrl)
        throw new AuthError(409, "no_console_key", "the console can't sign the link (CONSOLE_KMS_KEY, PORTAL_API_URL)");
      const staffId = req.staff?.id;
      if (!staffId) throw new AuthError(401, "not_signed_in", "sign in first");
      await auth.audit(
        staffId,
        "ticket_file_opened",
        { id: f.ticketId, number: Number(f.number), fileId: f.id },
        req.ip,
      );
      return { url: fileLink(config.consoleKey, config.portalApiUrl, f.id), expiresIn: FILE_LINK_SECONDS };
    },
  );
}
