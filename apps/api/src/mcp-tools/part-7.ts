/** The console's MCP tools, part 7 of 7, in the catalogue's order. */
import { z } from "zod";
import * as addons from "../addons.js";
import * as billing from "../billing.js";
import * as coursePoints from "../course-points.js";
import { LOG_KINDS } from "../logs.js";
import * as money from "../marketplace-money.js";
import * as operations from "../operations.js";
import { confirm, empty, from, id, type ToolSpec } from "../mcp-tool-kit.js";
import { withId } from "./fields.js";

export const consoleTools7: ToolSpec[] = [
  {
    name: "save_marketplace_payouts",
    title: "Marketplace payout settings",
    method: "PUT",
    path: "/api/marketplace/payouts",
    input: from(money.MarketplacePayouts, { confirm }),
    dangerous: true,
    description:
      "How marketplace money reaches organisations (ADR 0205): the payment providers, Stripe's options, the commission, hold days, payout schedule and release, refunds and disputes, and how the organisation's side is billed. Send every field (read platform_marketplace first). Releasing a payout run stays in the console's pages. Ask first.",
  },
  {
    name: "save_marketplace_exception",
    title: "A marketplace exception",
    method: "PUT",
    path: "/api/marketplace/exceptions/{id}",
    input: from(money.SaveMarketplaceException, { id: id("Organisation"), confirm }),
    dangerous: true,
    description:
      "Let one organisation use other ways or terms than the defaults (null keeps the default): its own payment account on a marketplace-only platform, another sale model, providers or commission (ADR 0205). Ask first.",
  },
  {
    name: "remove_marketplace_exception",
    title: "Remove a marketplace exception",
    method: "DELETE",
    path: "/api/marketplace/exceptions/{id}",
    input: z.object({ id: id("Organisation"), confirm }),
    dangerous: true,
    description: "The organisation follows the platform's defaults again. Ask first.",
  },
  {
    name: "backfill_platform_payments",
    title: "Read past payments from Stripe",
    method: "POST",
    path: "/api/finance/backfill",
    input: empty,
    description:
      "Read the past payments from Stripe into the ledger once; running it again changes nothing already there.",
  },
  {
    name: "platform_organisation_plans",
    title: "Organisations' plans",
    method: "GET",
    path: "/api/organisation-plans",
    input: z.object({ q: z.string().trim().max(200).optional().describe("Organisation name or slug") }),
    query: ["q"],
    description:
      "Organisations (at most 200) with their effective plan, where it comes from (subscription or set by the team), learners, active learners and storage.",
  },
  {
    name: "set_platform_organisation_plan",
    title: "Set an organisation's plan by hand",
    method: "PUT",
    path: "/api/organisations/{id}/plan",
    input: from(operations.OrganisationPlan, { id: id("Organisation"), confirm }),
    dangerous: true,
    description:
      'Give an organisation a plan by hand (free, pro, business, enterprise) with extra learner packs, until a date and a note, without payment; null removes it and the subscription applies again. addons gives recurring add-ons with it ({ "lab_node": 1 }, up to each one\'s highest quantity; left out: unchanged). Name the plan and ask first.',
  },
  {
    name: "organisation_addon_requests",
    title: "Add-ons asked for, and their invoices",
    method: "GET",
    path: "/api/finance/addon-requests",
    input: empty,
    description:
      "Add-ons organisations asked for to be quoted (consulting and subject review by the hour, Enterprise onboarding) that wait for their invoice: organisation, rough quantity, their message, the ticket and the catalogue's price; and the last 100 invoices the team sent for them. Sending an invoice is done in the console's pages.",
  },
  {
    name: "addon_invoice_status",
    title: "An add-on invoice's status",
    method: "GET",
    path: "/api/finance/addon-invoices/{id}",
    input: withId("Add-on order"),
    description:
      "Reads a sent add-on invoice from Stripe now: its status (open, paid, void, uncollectible), what is due and paid, tax and due date.",
  },
  {
    name: "organisation_addons",
    title: "An organisation's add-ons",
    method: "GET",
    path: "/api/organisations/{id}/addons",
    input: withId("Organisation"),
    description:
      "An organisation's add-ons: those given with a plan set by hand, its last 20 add-on orders (bought once or asked for, with amount and status) and its packs of course factory runs with what each has left. A part is null while the portal doesn't keep it yet.",
  },
  {
    name: "give_organisation_factory_runs",
    title: "Give course factory runs",
    method: "POST",
    path: "/api/organisations/{id}/run-credits",
    input: from(addons.GiveRuns, { id: id("Organisation"), confirm }),
    dangerous: true,
    description:
      "Give an organisation course factory runs beyond its plan's month, free of charge, as a pack valid 12 months, with a note why. Name the organisation and the number and ask first.",
  },
  {
    name: "learner_course_points",
    title: "A learner's course points",
    method: "GET",
    path: "/api/learners/{id}/points",
    input: withId("Learner's account"),
    description:
      "A platform learner's course points (the portal's ADR 0437): the balance, each lot (pro_month, refund, voucher or goodwill, with points left of total, when it expires, the reason and who in the team gave goodwill points) and the course features bought for points or money. points is null while the portal doesn't keep course features.",
  },
  {
    name: "give_learner_course_points",
    title: "Give a learner goodwill points",
    method: "POST",
    path: "/api/learners/{id}/points",
    input: from(coursePoints.GiveCoursePoints, { id: id("Learner's account"), confirm }),
    dangerous: true,
    description:
      "Give a platform learner course points as goodwill (1-200, lasting 1-365 days), with the reason (3-500 characters), which the learner's points list shows. Points have no money value and can't be bought. Name the learner, points, days and reason and ask first.",
  },
  {
    name: "premium_settings",
    title: "Pro prices and trial",
    method: "GET",
    path: "/api/premium",
    input: empty,
    description:
      "Pro for learners: monthly and yearly price, trial days, terms address, and whether Stripe and its webhook are set up.",
  },
  {
    name: "save_premium_settings",
    title: "Change Pro prices and trial",
    method: "PUT",
    path: "/api/premium",
    input: from(billing.SavePremiumSettings, { confirm }),
    dangerous: true,
    description:
      "Set Pro's monthly and yearly price in cents, the trial days and the terms address; new purchases pay the new prices. Show the change and ask first.",
  },
  {
    name: "premium_terminations",
    title: "Cancellations and withdrawals",
    method: "GET",
    path: "/api/premium/terminations",
    input: empty,
    description:
      "The last 100 cancellations and withdrawals from the public form, those needing a person's review first: Pro, purchases from organisations (with the organisation and ticket they went to), courses on request and their features, with outcome, refund and whether they were handled.",
  },
  {
    name: "mark_premium_termination_handled",
    title: "Mark a cancellation handled",
    method: "POST",
    path: "/api/premium/terminations/{id}/handled",
    input: withId("Termination"),
    description: "Mark a cancellation or withdrawal as handled by the team.",
  },
  {
    name: "platform_plan_prices",
    title: "Plans, prices and costs",
    method: "GET",
    path: "/api/pricing",
    input: empty,
    description:
      "The organisations' plans with prices, learners, quotas (factoryRuns: course factory runs a month; missing: no limit) and whether they are published; the add-ons for organisations with prices, effect, plans, highest quantity, cost and whether they are offered (null while the portal doesn't keep them); the course features (read_aloud, audio_narrated, audio_dialog) with points and list cents per course size, audience (pro, free) and whether they are offered (null while the portal doesn't keep them); the cost assumptions behind them; and the learners' prices, AI limit per learner and what the platform's AI may cost a day.",
  },
  {
    name: "save_platform_plan_prices",
    title: "Change plans and prices",
    method: "PUT",
    path: "/api/pricing",
    input: from(billing.SavePricing, { confirm }),
    dangerous: true,
    description:
      "Change the organisations' plans (prices, learners, quotas, published), the add-ons for organisations (send each add-on's every field), the course features (send each feature's prices, audience and published), the cost assumptions or the learners' side (prices, AI limit per learner, the platform's AI budget a day); only the parts given change. Published prices reach every customer: show the change and ask first.",
  },

  // ── Team: the console's own accounts, read only. Changing them (roles, disabling, enabling, unlocking,
  // resetting a sign-in, adding someone) is never a tool: an agent reads what the portal's people wrote
  // (tickets, messages, names) and could be steered into it. It is done in the console's pages, with a
  // fresh second step (team.ts). ──
  {
    name: "platform_team",
    title: "The platform team",
    method: "GET",
    path: "/api/team",
    input: empty,
    description:
      "Everyone in the console's platform team with their roles, whether they finished setting up their sign-in, are locked or disabled, how many passkeys they have, and their last sign-in.",
  },
  {
    name: "platform_team_audit",
    title: "What happened in the console",
    method: "GET",
    path: "/api/logs/console",
    input: z.object({
      kind: z
        .enum(LOG_KINDS)
        .optional()
        .describe(
          "Only one kind: changes, sign-ins, access (reading or exporting people's data), team (members, roles, passkeys, MCP tokens) or mcp (tool calls); default all",
        ),
      person: id("Team member").optional().describe("Only what this team member did, or what was done to them"),
      q: z.string().max(100).optional().describe("Words in the action or its details"),
      before: z.string().regex(/^\d+$/).optional().describe("The next page: the `next` of the previous answer"),
    }),
    query: ["kind", "person", "q", "before"],
    description:
      "The console's own log, newest first (100 a page): sign-ins, the team's changes, reading of people's data, and every action, also those through MCP tools.",
  },
];
