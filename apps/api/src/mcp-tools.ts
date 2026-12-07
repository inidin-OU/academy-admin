import { type ToolSpec } from "./mcp-tool-kit.js";
import { consoleTools1 } from "./mcp-tools/part-1.js";
import { consoleTools2 } from "./mcp-tools/part-2.js";
import { consoleTools3 } from "./mcp-tools/part-3.js";
import { consoleTools4 } from "./mcp-tools/part-4.js";
import { consoleTools5 } from "./mcp-tools/part-5.js";
import { consoleTools6 } from "./mcp-tools/part-6.js";
import { consoleTools7 } from "./mcp-tools/part-7.js";

export { reads, routeOf, type ToolSpec } from "./mcp-tool-kit.js";

/**
 * The console's MCP tools (/api/mcp, ADR 0261): one per console capability, named, described
 * and shaped as the portal's platform tools (its modules/mcp/tools-platform.ts and the platform part
 * of tools-files.ts) wherever the console has the route. Each tool runs its route in-process as the
 * token's team member (mcp.ts), so the route's guard and validation decide, exactly as for the pages;
 * who sees a tool follows from that route's guard. Inputs reuse the routes' own schemas.
 *
 * Left out, as in the portal: secrets of other systems (AI provider, web search, DeepL and payment
 * keys, the Slack app's and the mail relay's secrets, a proxy's sign-in), one-time tokens and start
 * passwords handed to the caller for someone else, files with full tax numbers and IBANs, and
 * releasing a payout run. Anything irreversible, wide-reaching, costly or touching other people's
 * sign-in and roles asks first (confirm: true).
 */

/** Every tool, in the catalogue's order: the parts in mcp-tools/. */
export const TOOLS: readonly ToolSpec[] = [
  ...consoleTools1,
  ...consoleTools2,
  ...consoleTools3,
  ...consoleTools4,
  ...consoleTools5,
  ...consoleTools6,
  ...consoleTools7,
];

export const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

/**
 * The portal's platform tools the console has no tool for, and why (ADR 0261):
 * the console has no such route, or the route hands out a secret.
 */
export const NOT_HERE = {
  noRoute: ["creative_platform_trainers", "set_creative_platform_trainer"],
  secretHandedOut: ["add_platform_team_member"],
  /** Managing the console's own team: only in its pages, with a fresh second step. */
  /**
   * Entering, deciding and measures on accounts (portal ADR 0332): legal decisions about someone's
   * content or account a person takes in the console's pages. A report's text and an email are
   * other people's words an agent would read, so they could steer it; as the portal keeps an
   * organisation's decisions from tools.
   */
  moderationDecisions: ["enter_content_notice", "decide_content_notice", "moderate_account", "lift_account_moderation"],
  /** Sending an organisation an invoice asks it for money, like releasing a payout run pays it: only in the console's pages. */
  invoicing: ["send_addon_invoice"],
  /**
   * A reviewer's judgement of the claims the factory couldn't prove ("confirmed by a person"): a
   * block's text is words an agent would read, so it could steer it into confirming them; only in
   * the console's pages, like the decisions above.
   */
  reviewDecisions: ["judge_kit_claims"],
  /**
   * Steps on a member of an organisation (sign-out, lockout, second step, access link, erasure, a
   * new global administrator) only on the organisation's instruction, with a fresh second step, in
   * the console's pages (the portal's ADR 0433): an agent reading tickets could be
   * steered into them. The same steps for free learners stay tools.
   */
  orgInstructions: [
    "set_organisation_owner",
    "sign_out_person",
    "unlock_person_sign_in",
    "reset_person_two_factor",
    "email_person_access_link",
    "remove_person_from_organisation",
  ],
  /**
   * An erasure on the controller's instruction before the day (the portal's ADR 0374, 0439):
   * irreversible, resting on an instruction checked by hand in its ticket, whose text could steer an
   * agent. One person enters it, a second confirms it, each in the console's pages after a fresh second step.
   */
  erasureInstructions: ["enter_erasure_instruction", "confirm_erasure_instruction", "withdraw_erasure_instruction"],
  /**
   * An administrator's steps on a platform account without a purpose, and opening a ticket in a
   * person's name (ADR 0022): a person does these in the console's pages. An agent acts on a platform
   * account only through support's tools, with the ticket that account reported.
   */
  accountsWithoutPurpose: [
    "sign_out_account",
    "unlock_account_sign_in",
    "reset_account_two_factor",
    "email_account_access_link",
    "set_account_pro",
    "open_ticket_for_account",
  ],
  teamManagement: [
    "change_platform_team_roles",
    "remove_platform_team_member",
    "enable_platform_team_member",
    "unlock_platform_team_member",
    "reset_platform_team_member_second_step",
  ],
} as const;
