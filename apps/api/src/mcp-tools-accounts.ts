import { z } from "zod";
import * as accounts from "./accounts.js";
import { confirm, empty, from, id, type ToolSpec } from "./mcp-tool-kit.js";
import * as people from "./people.js";
import * as privacy from "./privacy.js";

/**
 * The platform accounts' tools (ADR 0022): the list and the figures, the paying accounts, and
 * support's steps on an account, each with the ticket that account reported. In a file of their own,
 * as mcp-tools.ts is full. An administrator's steps without a purpose and a ticket opened in a
 * person's name are no tools (NOT_HERE.accountsWithoutPurpose there). The platform jobs are done by
 * the portal with its Redis and mailer; a tool waits up to ten seconds, then platform_job follows it.
 */

/** Only the term as a header: lists that need no purpose. */
const SEARCH_ONLY: Record<string, string> = { q: privacy.SEARCH_HEADER };
/** Support on a platform account: the ticket that account reported (ADR 0022). */
const TICKET = {
  ticket: z.coerce
    .number()
    .int()
    .positive()
    .describe("The number of the platform queue's ticket this account reported; another person's ticket is refused."),
  accessNote: z.string().trim().max(500).optional().describe("A few words, if any; they go into the console's log."),
};

export const ACCOUNT_TOOLS: readonly ToolSpec[] = [
  {
    name: "sign_out_learner",
    title: "Sign a free learner out everywhere",
    method: "POST",
    path: "/api/learners/{id}/sign-out",
    input: z.object({ id: id("Learner's account"), confirm, ...TICKET }),
    dangerous: true,
    description:
      "End every session of a platform account without an organisation, from the ticket that account reported (its number in ticket).",
  },
  {
    name: "unlock_learner_sign_in",
    title: "Lift a free learner's sign-in lockout",
    method: "POST",
    path: "/api/learners/{id}/unlock",
    input: z.object({ id: id("Learner's account"), confirm, ...TICKET }),
    dangerous: true,
    description:
      "Lift the sign-in lockout of a platform account without an organisation, from the ticket that account reported. Only once support knows it is really them: ask first.",
  },
  {
    name: "reset_learner_two_factor",
    title: "Reset a free learner's second step",
    method: "POST",
    path: "/api/learners/{id}/reset-two-factor",
    input: z.object({ id: id("Learner's account"), confirm, ...TICKET }),
    dangerous: true,
    description:
      "Remove a free learner's authenticator and recovery codes and end their sessions, from the ticket that account reported. Only once support knows it is really them: ask first.",
  },
  {
    name: "email_learner_access_link",
    title: "Email a free learner an access link",
    method: "POST",
    path: "/api/learners/{id}/access-link",
    input: z.object({ id: id("Learner's account"), confirm, ...TICKET }),
    dangerous: true,
    description:
      "Email a free learner a password reset (or a sign-in link when they have no password), from the ticket that account reported. The link goes only to their email, never to you. Ask first.",
  },
  {
    name: "list_platform_learners",
    title: "Paying accounts",
    method: "GET",
    path: "/api/learners",
    input: from(people.LearnersQuery),
    headers: SEARCH_ONLY,
    description:
      "The platform accounts that pay: Pro now or anything paid (at most 200), by email or name, with their Pro, subscription and what they paid; the free accounts only as figures.",
  },
  {
    name: "list_platform_accounts",
    title: "Platform accounts",
    method: "GET",
    path: "/api/accounts",
    input: from(accounts.AccountsQuery),
    query: ["page"],
    headers: SEARCH_ONLY,
    description:
      "Every platform account (without an organisation), newest first, 50 a page, or those whose email or name holds q: name, email, registered, status (confirmed, unconfirmed, deletion requested) and plan (free, pro). What was given at registration, nothing more.",
  },
  {
    name: "platform_account_figures",
    title: "Platform accounts in figures",
    method: "GET",
    path: "/api/accounts/stats",
    input: empty,
    description:
      "How many platform accounts there are: all, Free, Pro, new this and last month, active in the last 30 days, deletions requested. No names.",
  },

  {
    name: "set_learner_pro",
    title: "Give a learner Pro by hand",
    method: "PUT",
    path: "/api/learners/{id}/plan",
    input: from(people.LearnerPlan, { id: id("Learner's account"), confirm, ...TICKET }),
    dangerous: true,
    description:
      "Give a platform learner Pro without payment (until a date or open-ended, with a note), or end it, from the ticket that account reported. Ask first.",
  },
];
