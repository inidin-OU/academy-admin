/** The kinds of the console's own log, as the API's logs.ts splits it. */
export const LOG_KINDS = ["all", "changes", "sign-ins", "access", "team", "mcp"] as const;
export type LogKind = (typeof LOG_KINDS)[number];

export interface LogLine {
  id: string;
  at: string;
  action: string;
  kind: Exclude<LogKind, "all">;
  detail: Record<string, unknown>;
  ip: string | null;
  by: { id: string; name: string; email: string } | null;
  /** Done to the person asked for, by someone else. */
  about: boolean;
}

/** The query of /api/logs/console: only what is set, "all" left out. */
export function logQuery(o: { kind: LogKind; person?: string; q?: string; before?: string }): string {
  const p = new URLSearchParams();
  if (o.kind !== "all") p.set("kind", o.kind);
  if (o.person) p.set("person", o.person);
  if (o.q?.trim()) p.set("q", o.q.trim());
  if (o.before) p.set("before", o.before);
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** A role's rights, as the API's /api/team/roles gives them (team.ts rightsOf). */
export interface RoleRights {
  role: string;
  reads: string[];
  writes: string[];
  watches: boolean;
  reviewsKits: boolean;
  accountingArchive: boolean;
  adminOnly: boolean;
}

/** The roles in the order the team page lists them, as the API's ROLES. */
export const ROLES = ["admin", "operations", "ai", "support", "content", "accounting", "auditor", "reviewer"] as const;
