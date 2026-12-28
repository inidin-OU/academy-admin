// What each role may read and change, function by function: the guard, the menu and route-access.json read it.
import { access, watchers } from "./access.js";
import { ROLES, type Role } from "./auth.js";

/*
 * What each role may do, function by function (the owner, 29.11.2026: "je Rolle die entsprechende
 * Routenberechtigung … für alle"). Every route asks for one function, to read or to change it
 * (guard.ts); the menu shows a page when its function may be read, and a page shows only the parts
 * whose function the role holds. A function that belongs to one topic but is used on another topic's
 * page has a name of its own (organisations.plan is Finance's, shown on the organisations page): that
 * is the delegation, as in the portal (packages/contracts/src/permissions.ts there).
 *
 * The roles are fixed bundles (no rights per person). test/route-access.json holds who may call each
 * route; a change here shows there, in the same PR.
 */

/** Who reads a function and who changes it. Changing implies reading in every list. */
export interface FunctionAccess {
  read: readonly Role[];
  write: readonly Role[];
}

const { overview, operations, support, courses, ai, finance, team } = access;
/** Readers as an area's, changers only the administrators: functions the owner keeps for them ("Bleibt nur Admin"). */
const adminChanges = (area: FunctionAccess): FunctionAccess => ({ read: area.read, write: ["admin"] });
/** The roles of several lists, each once, in the roles' order. */
const anyOf = (...lists: (readonly Role[])[]): readonly Role[] => ROLES.filter((r) => lists.some((l) => l.includes(r)));
/** Readers only, nobody changes through this function. */
const readOnly = (read: readonly Role[]): FunctionAccess => ({ read, write: [] });
/** The course factory's lists: reviewers read what they approve, auditors read along (the portal's guards.roles there). */
const reviewReaders: readonly Role[] = ["admin", "content", "auditor", "reviewer"];
const reviewers: readonly Role[] = ["admin", "content", "reviewer"];

/** Every function of the console with the roles that read it and the roles that change it. */
export const FUNCTIONS = {
  // ── Everyone: the overview, the handbook, one's own account and agent tokens ──
  overview,
  // ── The watching team: attention, the server, the platform's log and jobs ──
  watch: readOnly(watchers),
  /** One platform job a team member asked for: whoever asked follows it. */
  jobs: readOnly(ROLES),
  serverProbes: { read: watchers, write: operations.write },
  /** Server → Updates (ADR 0029): the watching team sees the updates and orders; only administrators send one. */
  serverUpdates: { read: watchers, write: ["admin"] },
  /** A server's info lines on demand (ADR 0052): only administrators fetch them and read what came. */
  serverLogs: { read: ["admin"], write: ["admin"] },
  restoreChecks: { read: watchers, write: operations.write },
  /** Server → Post-quantum (ADR 0035): which connections use the post-quantum key exchange; read only. */
  postQuantum: readOnly(watchers),
  /** The security watch (ADR 0013): the watching team reads the findings, administrators set who gets the mails and check now. */
  security: { read: watchers, write: ["admin"] },
  // ── Operations ──
  settings: operations,
  ageGroups: operations,
  videos: operations,
  organisations: operations,
  /** The list of organisations, each role with only the fields of the functions it holds (operations.ts). */
  "organisations.list": readOnly(anyOf(operations.read, support.write, finance.read, ai.write)),
  "organisations.owner": { read: anyOf(operations.read, support.write), write: support.write },
  "organisations.plan": { read: finance.read, write: finance.write },
  /** An organisation's AI quota: AI's and accounting's (the owner, 29.11.2026); accounting sees no other AI setting. */
  "organisations.aiQuota": {
    read: anyOf(operations.read, ai.write, finance.write),
    write: anyOf(ai.write, finance.write),
  },
  "organisations.reviewModel": ai,
  "organisations.knowledge": operations,
  "organisations.labImages": operations,
  "organisations.erase": operations,
  organisationSignups: operations,
  betaCodes: operations,
  "betaCodes.planEnd": { read: anyOf(operations.read, finance.read), write: finance.write },
  betaApplications: operations,
  companionModels: operations,
  contentCredentials: adminChanges(operations),
  dsaOrders: { read: ["admin"], write: ["admin"] },
  dsaRecipients: operations,
  knowledgeProtection: operations,
  labImages: operations,
  labNodes: operations,
  labOwnProjects: operations,
  legal: operations,
  liveServers: operations,
  mail: operations,
  maintenance: operations,
  "maintenance.lock": adminChanges(operations),
  mascot: adminChanges(operations),
  operator: operations,
  providers: operations,
  proxies: operations,
  slack: operations,
  // ── The platform's accounts (ADR 0022): the list for administrators and auditors, figures for operations too ──
  accounts: { read: ["admin", "auditor"], write: ["admin"] },
  "accounts.stats": readOnly(["admin", "auditor", "operations"]),
  // ── Support ──
  tickets: support,
  people: support,
  /**
   * Support on one platform account, opened from the ticket it reported (ADR 0022): its registration
   * data, the actions on it and Pro by hand. No list; auditors read along.
   */
  "learners.support": { read: anyOf(support.write, ["auditor"]), write: support.write },
  messages: support,
  community: support,
  moderation: support,
  "moderation.deadline": { read: support.read, write: operations.write },
  orgMascots: adminChanges(support),
  privacy: support,
  privacyErasures: { read: support.read, write: operations.write },
  retention: support,
  accountingArchive: readOnly(["accounting"]),
  // ── Courses ──
  kits: { read: reviewReaders, write: courses.write },
  "kits.review": { read: reviewReaders, write: reviewers },
  commons: courses,
  creative: courses,
  material: courses,
  labCatalog: courses,
  labEnvironments: courses,
  labPlaythroughs: courses,
  labReferences: courses,
  // ── AI ──
  ai,
  liveProviders: ai,
  siteAssistant: ai,
  // ── Finance ──
  finance,
  billing: finance,
  addonInvoices: finance,
  learners: finance,
  marketplace: finance,
  "marketplace.settings": adminChanges(finance),
  // ── Team ──
  team,
  logs: team,
} as const satisfies Record<string, FunctionAccess>;

export type Fn = keyof typeof FUNCTIONS;
export type Mode = "read" | "write";
export const FUNCTION_NAMES = Object.keys(FUNCTIONS) as Fn[];

/** Whether someone's roles may read or change a function. Changing implies reading. */
export const may = (roles: readonly Role[] | null | undefined, fn: Fn, mode: Mode = "read"): boolean => {
  const f: FunctionAccess = FUNCTIONS[fn];
  return !!roles?.some((r) => f.write.includes(r) || (mode === "read" && f.read.includes(r)));
};

/** Every function someone's roles hold, as "fn" (reads) and "fn:write" (changes), for the web app and the MCP list. */
export const held = (roles: readonly Role[]): string[] =>
  FUNCTION_NAMES.flatMap((fn) => [
    ...(may(roles, fn) ? [fn] : []),
    ...(may(roles, fn, "write") ? [`${fn}:write`] : []),
  ]);

/** Who a route lets in, as its guard says (guard.ts): one function, to read or to change. */
export type RouteAccess = { fn: Fn; mode: Mode };
export const allows = (roles: readonly Role[], a: RouteAccess): boolean => may(roles, a.fn, a.mode);
