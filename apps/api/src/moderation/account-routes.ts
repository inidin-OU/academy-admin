/** The statements of reasons, and a person's measures and statements as viewed with a purpose. */
import type { FastifyInstance } from "fastify";
import { guard } from "../guard.js";
import { readAccess } from "../privacy.js";
import { Id, newerPortal } from "./common.js";
import type { ModerationContext } from "./context.js";
import { LIST, listView, type NoticeRow } from "./notices.js";
import { organisationDays } from "./schemas.js";
import {
  measuresOf,
  measureView,
  STATEMENTS,
  type StatementRow,
  statementSummary,
  statementView,
} from "./statements.js";

/** The statements' list and a person's measures and statements, each with its own rights check. */
export function statementRoutes(app: FastifyInstance, c: ModerationContext) {
  const { sql, auth, account } = c;

  /** The recent statements of reasons, without names, facts or labels. */
  app.get("/api/statements", { preHandler: guard("moderation", "read") }, async () =>
    newerPortal(async () => ({
      statements: (await sql<StatementRow[]>`${STATEMENTS(sql)} order by s.created_at desc limit 100`).map(
        statementSummary,
      ),
    })),
  );

  /** A person's measures and statements of reasons; opening them is logged with the purpose. */
  app.get<{ Params: { id: string } }>(
    "/api/accounts/:id/moderation",
    { preHandler: guard("people", "read") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const access = await readAccess(sql, req);
      const a = await account(id);
      const view = await newerPortal(async () => {
        const measures = (await measuresOf(sql, id)).map(measureView);
        const statements = await sql<StatementRow[]>`${STATEMENTS(sql)}
        where s.account_id = ${id} or s.user_id in (select u.id from users u where u.account_id = ${id}) order by s.created_at desc limit 100`;
        const notices = await sql<
          NoticeRow[]
        >`${LIST(sql)} where n.affected_account_id = ${id} order by n.received_at desc limit 50`;
        const days = await organisationDays(sql);
        return {
          account: { id: a.id, name: a.name, email: a.email },
          inForce: measures.find((m) => m.inForce) ?? null,
          measures,
          statements: statements.map(statementView),
          notices: notices.map((n) => listView(n, days)),
        };
      });
      await auth.audit(req.staff!.id, "account_moderation_viewed", { accountId: id, email: a.email, access }, req.ip);
      return view;
    },
  );
}
