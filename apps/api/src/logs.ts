import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "./db.js";
import { guard } from "./guard.js";

/**
 * The console's own log (admin.audit), read by kind, by person and by words: the Logs area's console
 * pages and a team member's page. Admins and auditors read it (the team area's readers), as they read
 * the team: it holds every member's sign-ins with their addresses. It only reads; nothing removes or
 * changes a line.
 */
export const LOG_KINDS = ["all", "changes", "sign-ins", "access", "team", "mcp"] as const;
export type LogKind = (typeof LOG_KINDS)[number];

/** Signing in and confirming it's you. */
const SIGN_INS = ["login", "login_failed", "login_refused", "second_step_confirmed", "password_set", "totp_enrolled"];
/** Who is in the team, with which roles, and how they sign in or let agents in. */
const TEAM = [
  "staff_created",
  "passkey_added",
  "passkey_removed",
  "passkey_renamed",
  "passkeys_removed",
  "mcp_token_created",
  "mcp_token_revoked",
];
/** Reading people's or organisations' data, or taking it out of the console: what a data protection audit asks for. */
const ACCESS = /_(viewed|read|listed|searched|exported)$/;
/** Named like a reading, but no one's data: a change (a model listed for the app) or a shop's page. */
const NOT_ACCESS = ["companion_model_listed", "material_standard_link_read"];

/** Which kind a line is: the pages' badge, and the same split as the filter below. */
export function kindOf(action: string): Exclude<LogKind, "all"> {
  if (SIGN_INS.includes(action)) return "sign-ins";
  if (action.startsWith("team_") || TEAM.includes(action)) return "team";
  if (action === "mcp_tool") return "mcp";
  if (ACCESS.test(action) && !NOT_ACCESS.includes(action)) return "access";
  return "changes";
}

const Query = z.object({
  kind: z.enum(LOG_KINDS).default("all"),
  /** Lines this team member did, or that were done to them (their roles, sign-in, passkeys). */
  person: z.uuid().optional(),
  /** Words in the action or its details. */
  q: z.string().trim().max(100).optional(),
  /** The next page: lines older than this one. */
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export interface LogLine {
  id: string;
  at: string;
  action: string;
  kind: Exclude<LogKind, "all">;
  detail: Record<string, unknown>;
  ip: string | null;
  by: { id: string; name: string; email: string } | null;
  /** Whether the person asked for was the one acting (or the one it was done to). */
  about: boolean;
}

export function logRoutes(app: FastifyInstance, db: Db) {
  const sql = db.admin;

  app.get("/api/logs/console", { preHandler: guard("logs", "read") }, async (req) => {
    const query = Query.parse(req.query);
    const kind = (() => {
      switch (query.kind) {
        case "sign-ins":
          return sql`a.action = any(${SIGN_INS})`;
        case "team":
          return sql`(a.action like 'team\\_%' or a.action = any(${TEAM}))`;
        case "mcp":
          return sql`a.action = 'mcp_tool'`;
        case "access":
          return sql`a.action ~ ${ACCESS.source} and not (a.action like 'team\\_%' or a.action = any(${[...SIGN_INS, ...TEAM, ...NOT_ACCESS]}))`;
        case "changes":
          return sql`not (a.action = any(${[...SIGN_INS, ...TEAM, "mcp_tool"]}) or a.action like 'team\\_%' or (a.action ~ ${ACCESS.source} and not a.action = any(${NOT_ACCESS})))`;
        default:
          return sql`true`;
      }
    })();
    const person = query.person
      ? sql`(a.staff_id = ${query.person} or a.detail->>'id' = ${query.person} or a.detail->>'of' = ${query.person})`
      : sql`true`;
    const words = query.q ? `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const text = words ? sql`(a.action ilike ${words} or a.detail::text ilike ${words})` : sql`true`;
    const before = query.before ? sql`a.id < ${query.before}` : sql`true`;
    const rows = await sql<
      {
        id: string;
        at: Date;
        staffId: string | null;
        action: string;
        detail: Record<string, unknown>;
        ip: string | null;
        name: string | null;
        email: string | null;
      }[]
    >`
      select a.id::text, a.at, a.staff_id, a.action, a.detail, a.ip, s.name, s.email
      from admin.audit a left join admin.staff s on s.id = a.staff_id
      where ${kind} and ${person} and ${text} and ${before}
      order by a.id desc limit ${query.limit + 1}`;
    const more = rows.length > query.limit;
    const lines = rows.slice(0, query.limit).map((r): LogLine => ({
      id: r.id,
      at: r.at.toISOString(),
      action: r.action,
      kind: kindOf(r.action),
      detail: r.detail ?? {},
      ip: r.ip,
      by: r.staffId && r.email ? { id: r.staffId, name: r.name ?? r.email, email: r.email } : null,
      about: !!query.person && r.staffId !== query.person,
    }));
    // Reading the log is itself in it: which kind, whose lines and which page, never the words searched for.
    await sql`insert into admin.audit (staff_id, action, detail, ip) values (${req.staff!.id}, 'logs_read',
      ${sql.json({ kind: query.kind, ...(query.person ? { person: query.person } : {}), ...(query.before ? { before: query.before } : {}), searched: !!query.q } as never)}, ${req.ip})`;
    return { entries: lines, next: more ? lines.at(-1)!.id : null };
  });
}
