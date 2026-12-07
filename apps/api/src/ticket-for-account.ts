import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { tellNow } from "./ticket-mail.js";

/**
 * A ticket support opens for a platform account (ADR 0022): for someone who can't sign in and so can't
 * open one in the portal, from their mail or the website's contact form. The address exactly as they wrote it.
 */
export const ForAccount = z.object({
  email: z.string().trim().toLowerCase().max(320).pipe(z.email()),
  subject: z.string().trim().min(3).max(200),
  category: z.enum(["question", "problem", "access", "billing", "other", "data_request"]).default("access"),
  body: z.string().trim().min(1).max(20_000),
});

/** The route, beside the ticket system's own (tickets.ts); its reporter's mail as theirs (ticket-mail.ts). */
export function ticketForAccountRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  /**
   * Opens a ticket in the platform's queue for the platform account with exactly this address (ADR
   * 0022): its owner is the reporter, sees it in the portal and gets a mail they can answer. The answer
   * is the same whether an account has the address or not, so the console is no lookup for addresses;
   * the log keeps who opened it and for which account, never the address typed.
   */
  app.post("/api/tickets/for-account", { preHandler: guard("tickets", "write") }, async (req, reply) => {
    const body = ForAccount.parse(req.body);
    const [account] = await sql<
      { id: string }[]
    >`select id from accounts where email = ${body.email} and tenant_id is null`;
    let opened: { id: string; number: string } | null = null;
    if (account) {
      opened = await sql.begin(async (tx) => {
        const [t] = await tx<{ id: string; number: string }[]>`
          insert into support_tickets (tenant_id, reporter_account_id, reporter_user_id, queue, subject, category, status, first_response_at)
          values (null, ${account.id}, null, 'platform', ${body.subject}, ${body.category}, 'open', now())
          returning id, number::text as number`;
        if (!t) throw new Error("the ticket wasn't opened");
        await tx`insert into support_ticket_messages (ticket_id, author_account_id, author_user_id, side, body, internal)
          values (${t.id}, null, null, 'platform', ${body.body}, false)`;
        await tx`insert into support_ticket_events (ticket_id, actor_account_id, actor_user_id, kind, value)
          values (${t.id}, null, null, 'opened', 'platform')`;
        return t;
      });
      await tellNow(db, config, opened.id, "reply").catch((err: unknown) => app.log.error(err));
    }
    await auth.audit(
      req.staff!.id,
      "ticket_opened_for_account",
      { accountId: account?.id ?? null, ...(opened ? { id: opened.id, number: Number(opened.number) } : {}) },
      req.ip,
    );
    return reply.code(202).send({ accepted: true });
  });
}
