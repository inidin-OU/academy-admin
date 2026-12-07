/**
 * The purpose the team states when it opens or acts on a person's data (the portal's ADR 0305), and an
 * organisation's instruction for acting on its members (ADR 0433): the forms, the checks and the headers.
 */
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { AuthError } from "../auth.js";
import type { Sql } from "../db.js";

/** Why someone of the team opens a person's data. */
export const ACCESS_PURPOSES = [
  "support_request",
  "sign_in_help",
  "data_request",
  "security",
  "legal_duty",
  "fault",
  "audit",
  "other",
] as const;
/** One of ACCESS_PURPOSES. */
export type AccessPurposeKind = (typeof ACCESS_PURPOSES)[number];

/** The fields every route about a person takes, in its body or (for reading) its query string. */
export const AccessFields = {
  accessPurpose: z
    .enum(ACCESS_PURPOSES)
    .describe(
      "Why you open this person's data: support_request, sign_in_help, data_request, security, legal_duty, fault, audit or other. It goes into the console's log.",
    ),
  accessNote: z
    .string()
    .trim()
    .max(500)
    .default("")
    .describe("A few words on why (at least 5 characters when there is no ticket, 10 for other)."),
  ticket: z.coerce
    .number()
    .int()
    .positive()
    .max(2_147_483_647)
    .optional()
    .describe("The number of the platform's support ticket you work on, if there is one."),
};
/** The purpose fields as one form, unchecked: accessOf checks them. */
export const Access = z.object(AccessFields);

/** The stated purpose, as the console's log keeps it. */
export interface AccessPurpose {
  purpose: AccessPurposeKind;
  note: string;
  ticket: number | null;
}

const required = () =>
  new AuthError(
    400,
    "access_purpose_required",
    "say why you open this person's data: a purpose and a ticket number or a few words",
  );

/**
 * The purpose a request states, checked: a purpose from the list; a ticket of the platform's queue or
 * at least five characters of note; for "other" always ten. Refused before anything is read or done.
 */
export async function accessOf(sql: Sql, input: unknown): Promise<AccessPurpose> {
  const parsed = Access.safeParse(input ?? {});
  if (!parsed.success) {
    if (parsed.error.issues.some((i) => i.path[0] === "accessPurpose")) throw required();
    if (parsed.error.issues.some((i) => i.path[0] === "ticket"))
      throw new AuthError(400, "ticket_unknown", "the ticket number must be a number of the platform's queue");
    throw new AuthError(400, "validation_failed", "check the purpose's fields");
  }
  const a = parsed.data;
  if (a.accessPurpose === "other" && a.accessNote.length < 10)
    throw new AuthError(400, "access_note_required", "for another purpose, say in at least ten characters what it is");
  if (!a.ticket && a.accessNote.length < 5) throw required();
  if (a.ticket) {
    const [t] = await sql`select 1 from support_tickets where number = ${a.ticket} and queue = 'platform'`;
    if (!t) throw new AuthError(400, "ticket_unknown", "there is no ticket with this number in the platform's queue");
  }
  return { purpose: a.accessPurpose, note: a.accessNote, ticket: a.ticket ?? null };
}

/**
 * Reading routes take the purpose and a search term as request headers, never in the address: the
 * server's access log keeps a request's path and query string, and a name, an email or a note has no
 * place there. Values are URI-encoded (headers are ASCII). Changing routes take them in the body.
 */
export const ACCESS_HEADERS = {
  accessPurpose: "x-academy-access-purpose",
  accessNote: "x-academy-access-note",
  ticket: "x-academy-access-ticket",
} as const;
/** The header a reading route takes its search term in (URI-encoded), never the address. */
export const SEARCH_HEADER = "x-academy-search";
/** What must never come in a query string: the search term and the purpose. */
const PERSONAL_QUERY = ["q", "search", "accessPurpose", "accessNote", "ticket"];

/** A request header, URI-decoded; undefined without it, a refusal when it is not URI-encoded. */
export function header(req: FastifyRequest, name: string): string | undefined {
  const v = req.headers[name];
  if (typeof v !== "string") return undefined;
  try {
    return decodeURIComponent(v);
  } catch {
    throw new AuthError(400, "validation_failed", `the header ${name} is not URI-encoded`);
  }
}

/** Refuses a search term or a purpose in the address, so it never reaches a log. */
export function noPersonalQuery(req: FastifyRequest) {
  const q = (req.query ?? {}) as Record<string, unknown>;
  if (PERSONAL_QUERY.some((k) => k in q)) {
    throw new AuthError(
      400,
      "personal_data_in_url",
      "send the search term and the purpose as headers, never in the address",
    );
  }
}

/** The purpose a reading route states in its headers, checked as accessOf does. */
export async function readAccess(sql: Sql, req: FastifyRequest): Promise<AccessPurpose> {
  noPersonalQuery(req);
  const input: Record<string, unknown> = {};
  for (const [field, name] of Object.entries(ACCESS_HEADERS)) {
    const v = header(req, name);
    if (v !== undefined) input[field] = v;
  }
  return accessOf(sql, input);
}

/** The search term a reading route takes in its header ("" without one). */
export const searchOf = (req: FastifyRequest) => header(req, SEARCH_HEADER) ?? "";

/** The ticket for a job's payload: the portal names it in the person's notice (its ADR 0305). */
export const ticketOf = (a: AccessPurpose): { ticket?: number } => (a.ticket ? { ticket: a.ticket } : {});

/**
 * Acting on a member of an organisation (signing out, a second step, a lockout, an access link,
 * erasing, making someone its global administrator) needs the organisation's instruction (the
 * portal's ADR 0433): the ticket of the stated purpose, which the portal checks
 * (open, in the platform's queue, opened by one of the organisation's global administrators), or,
 * when no administrator can be reached, `noReachableAdmin` with a note of at least 30 characters on
 * how support checked it may act.
 */
export const InstructionFields = {
  noReachableAdmin: z
    .boolean()
    .optional()
    .describe(
      "True only when the organisation has no administrator support can reach; then `verification` says how support checked it may act.",
    ),
  verification: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .describe("How support checked it may act without an administrator's ticket (at least 30 characters)."),
};
/** An organisation's instruction as instructionOf finds it: the ticket, or the exception with its note. */
export type Instruction = { ticket: number } | { exception: "no_reachable_admin"; verification: string };

/** The instruction for acting on a member: the purpose's ticket, or no reachable admin with a 30-character note. */
export function instructionOf(access: AccessPurpose, input: unknown): Instruction {
  if (access.ticket) return { ticket: access.ticket };
  const parsed = z.object(InstructionFields).safeParse(input ?? {});
  const v = parsed.success ? parsed.data : {};
  if (v.noReachableAdmin && (v.verification ?? "").length >= 30)
    return { exception: "no_reachable_admin", verification: v.verification! };
  throw new AuthError(
    400,
    "instruction_required",
    "acting on a member of an organisation needs its instruction: the ticket one of its global administrators opened, or, if none can be reached, a note of how you checked you may act",
  );
}
