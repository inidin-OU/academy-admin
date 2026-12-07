/** The notices' routes that ask no job of the portal: the queues, the organisation's deadline, a notice in full. */
import type { FastifyInstance } from "fastify";
import { guard } from "../guard.js";
import { readAccess } from "../privacy.js";
import { Id, newerPortal } from "./common.js";
import type { ModerationContext } from "./context.js";
import { listNotices, noticeView } from "./notices.js";
import { NOTICE_DAYS_KEY, NoticeQuery, organisationDays, SaveNoticeDays } from "./schemas.js";

/** The queues, the deadline and a notice in full, each with its own rights check. */
export function noticeRoutes(app: FastifyInstance, c: ModerationContext) {
  const { sql, auth } = c;

  /** The queues: no personal data, so no purpose is needed. */
  app.get("/api/notices", { preHandler: guard("moderation", "read") }, async (req) => {
    const { queue } = NoticeQuery.parse(req.query ?? {});
    return newerPortal(() => listNotices(sql, queue));
  });

  /**
   * The organisation's deadline, changed for portal and console at once: the portal escalates by the
   * stored value from its next sweep on (within a minute). Only the platform's settings people change it.
   */
  app.put("/api/notices/deadline", { preHandler: guard("moderation.deadline", "write") }, async (req) => {
    const { days } = SaveNoticeDays.parse(req.body ?? {});
    const before = await organisationDays(sql);
    await sql`insert into platform_settings (key, value, updated_by) values (${NOTICE_DAYS_KEY}, ${sql.json(days)}, null)
      on conflict (key) do update set value = excluded.value, updated_by = null, updated_at = now()`;
    await auth.audit(req.staff!.id, "notice_deadline_changed", { from: before, to: days }, req.ip);
    return { organisationDays: await organisationDays(sql) };
  });

  /** A notice in full (reporter, item, excerpt, person concerned); opening it is logged with its purpose. */
  app.get<{ Params: { id: string } }>("/api/notices/:id", { preHandler: guard("moderation", "read") }, async (req) => {
    const { id } = Id.parse(req.params);
    const access = await readAccess(sql, req);
    const view = await newerPortal(() => noticeView(sql, id));
    await auth.audit(req.staff!.id, "notice_viewed", { noticeId: id, ref: view.notice.ref, access }, req.ip);
    return view;
  });
}
