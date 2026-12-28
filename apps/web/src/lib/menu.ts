// The console's menu: its groups and pages, who sees each (by function), and the tabs the search finds.
import type { IconName } from "@/components/icons";
import { t, type MessageKey } from "@/lib/i18n";
import { MARKETPLACE_TABS } from "@/lib/marketplace";
import { NOTICE_QUEUES } from "@/lib/moderation";
import { KNOWLEDGE_TABS, WEB_SEARCH_TABS } from "@/lib/knowledge";

/** The tabs of the proxies page (/proxies). */
export const PROXY_TABS = ["proxies", "areas", "recent"] as const;
/** The tabs of the live page (/live): the relay nodes and the RTC targets (the console's ADR 0010). */
export const LIVE_TABS = ["relay", "rtc"] as const;
/** The server page's tabs, which the search finds one by one. */
export const SERVER_TABS = ["now", "history", "database", "restore", "installed", "updates", "pq"] as const;
/** The organisations page's tabs: the organisations, and the sign-ups still waiting for their email (the portal's ADR 0453). */
export const ORGANISATION_TABS = ["organisations", "signups"] as const;

export interface Page {
  key: string;
  /** The function (the API's permissions.ts) whose readers open the page. */
  fn: string;
  /** Functions of other topics that open the page too: whoever holds one sees only that part of it. */
  also?: string[];
  href: string;
  icon: IconName;
  /** The text under the page's title: what the search reads besides the page's name and its words (`search.keywords`). */
  about: MessageKey;
  /** The page's tabs (kept in the address's hash, components/tabs.tsx): found by the search on their own, with their labels under `of`. */
  tabs?: { keys: readonly string[]; of: string };
  /** Stays first in its group (the group's overview); the others follow in alphabetical order, as in the portal. */
  pin?: boolean;
  /** Listed under this page (its href) and unfolded with it; on its own when that page isn't shown. */
  under?: string;
  /** Shown only when the installation has this part: `site`, the website's schema (an installation without the website has no assistant). */
  needs?: Need;
}

/** A part an installation may lack; the shell learns from the API which ones it lacks. */
export type Need = "site";

/** Whether a page is in the menu (and the search) of an installation that lacks these parts. */
export const present = (p: Page, lacks: ReadonlySet<Need>) => !p.needs || !lacks.has(p.needs);

/**
 * The pages built in the console so far, in the menu's groups. `area` is the one whose readers open
 * the page; "watch" is what the whole watching team sees (attention, the server, the platform log and jobs); "kits"
 * the course factory's readers, reviewers among them; "accounting" the accounting role alone (the
 * accounting archive); "admin" the platform's administrators alone (the authority orders). The groups are the rail's areas, in the order
 * and with the icons and colours of the portal's platform area (the portal had watch and lab under
 * Operations; here they are areas of their own, since the watching team and the lab's readers differ).
 */
export const GROUPS: { group: string; icon: IconName; pages: Page[] }[] = [
  {
    group: "overview",
    icon: "home",
    pages: [{ key: "overview", fn: "overview", href: "/", icon: "globe", about: "overview.intro" }],
  },
  {
    group: "watch",
    icon: "eye",
    pages: [
      { key: "attention", fn: "watch", href: "/attention", icon: "attention", about: "attention.intro" },
      {
        key: "server",
        fn: "watch",
        href: "/server",
        icon: "server",
        about: "server.intro",
        tabs: { keys: SERVER_TABS, of: "server.tabs" },
      },
      // What the daily check of the installed packages against the known advisories found (ADR 0013).
      { key: "security", fn: "security", href: "/security", icon: "shieldCheck", about: "security.intro" },
    ],
  },
  {
    group: "operations",
    icon: "server",
    pages: [
      {
        key: "organisations",
        fn: "organisations.list",
        href: "/organisations",
        icon: "building",
        about: "organisations.intro",
        tabs: { keys: ORGANISATION_TABS, of: "organisationSignups.tabs" },
      },
      // The platform's accounts (ADR 0022): administrators and auditors.
      { key: "accounts", fn: "accounts", href: "/accounts", icon: "learners", about: "accounts.intro" },
      {
        key: "erasures",
        fn: "organisations.erase",
        href: "/organisations/erasures",
        icon: "log",
        under: "/organisations",
        about: "erasures.intro",
      },
      { key: "operator", fn: "operator", href: "/operator", icon: "globe", about: "operator.intro" },
      // The mascot (the portal's ADR 0365): the operations team reads, the administrators upload.
      { key: "mascot", fn: "mascot", href: "/mascot", icon: "star", about: "mascot.intro" },
      { key: "settings", fn: "settings", href: "/settings", icon: "sliders", about: "settings.intro" },
      // The closed beta (the portal's ADR 0401): codes for signing up while it is on.
      {
        key: "betaCodes",
        fn: "betaCodes",
        also: ["betaCodes.planEnd"],
        href: "/beta-codes",
        icon: "voucher",
        under: "/settings",
        about: "betaCodes.intro",
      },
      // The website's beta form, answered here with a code or a decline (the site's migration 0013).
      {
        key: "betaApplications",
        fn: "betaApplications",
        href: "/beta-applications",
        icon: "mail",
        under: "/settings",
        about: "betaApplications.intro",
      },
      // Organisations asking for the protection mode of their knowledge sources (the portal's ADR 0482).
      {
        key: "knowledgeProtection",
        fn: "knowledgeProtection",
        href: "/knowledge-protection",
        icon: "scales",
        under: "/settings",
        about: "knowledgeProtection.intro",
      },
      { key: "mail", fn: "mail", href: "/mail", icon: "mail", about: "mail.intro" },
      { key: "legal", fn: "legal", href: "/legal", icon: "scales", about: "legal.intro" },
      { key: "ageGroups", fn: "ageGroups", href: "/age-groups", icon: "ageGroups", about: "ageGroups.intro" },
      { key: "slack", fn: "slack", href: "/slack", icon: "hash", about: "slack.intro" },
      {
        key: "proxies",
        fn: "proxies",
        href: "/proxies",
        icon: "proxies",
        about: "proxies.intro",
        tabs: { keys: PROXY_TABS, of: "proxies.tabs" },
      },
      // The live relay's nodes (the console's ADR 0010).
      {
        key: "live",
        fn: "liveServers",
        href: "/live",
        icon: "nodes",
        about: "live.intro",
        tabs: { keys: LIVE_TABS, of: "live.tabs" },
      },
      // The provider register (the portal's ADR 0359): the privacy policy's list and Annex 3 of the agreement.
      { key: "providers", fn: "providers", href: "/providers", icon: "plug", about: "providerRegister.intro" },
      // The learning app's local models (the portal's ADR 0378): the list the portal fetches and signs for the app.
      {
        key: "companionModels",
        fn: "companionModels",
        href: "/companion-models",
        icon: "payments",
        about: "companionModels.intro",
      },
      {
        key: "contentCredentials",
        fn: "contentCredentials",
        href: "/content-credentials",
        icon: "shieldCheck",
        about: "contentCredentials.intro",
      },
      { key: "maintenance", fn: "maintenance", href: "/maintenance", icon: "wrench", about: "maintenance.intro" },
      // The DSA's duties (the portal's ADR 0331): orders for the administrators alone, the user numbers for operations.
      { key: "authorityOrders", fn: "dsaOrders", href: "/dsa/orders", icon: "scales", about: "dsaOrders.intro" },
      {
        key: "dsaRecipients",
        fn: "dsaRecipients",
        href: "/dsa/recipients",
        icon: "report",
        about: "dsaRecipients.intro",
      },
    ],
  },
  {
    group: "lab",
    icon: "flask",
    pages: [
      { key: "labNodes", fn: "labNodes", href: "/lab/nodes", icon: "nodes", about: "lab.nodesIntro" },
      // The image builder (the portal's ADR 0493): images as recipes, built on the nodes they're chosen for.
      { key: "labImages", fn: "labImages", href: "/lab/images", icon: "terminal", about: "labImages.intro" },
      { key: "labOwnProjects", fn: "labOwnProjects", href: "/lab/own-projects", icon: "folder", about: "lab.ownIntro" },
      {
        key: "labEnvironments",
        fn: "labEnvironments",
        href: "/lab/environments",
        icon: "terminal",
        about: "lab.envIntro",
      },
      // What new environments are made from (the portal's ADR 0493 K4c), kept here instead of in code.
      { key: "labCatalogue", fn: "labCatalog", href: "/lab/catalog", icon: "folder", about: "labCatalogue.intro" },
      { key: "labPlaythroughs", fn: "labPlaythroughs", href: "/lab/playthroughs", icon: "play", about: "lab.ptIntro" },
      // The reference authors and their projects (the portal's ADR 0450).
      {
        key: "labReferences",
        fn: "labReferences",
        href: "/lab/references",
        icon: "folder",
        about: "labReferences.intro",
      },
    ],
  },
  {
    group: "support",
    icon: "lifebuoy",
    pages: [
      { key: "people", fn: "people", href: "/people", icon: "lifebuoy", about: "people.intro" },
      { key: "messages", fn: "messages", href: "/messages", icon: "chat", about: "messages.intro" },
      { key: "tickets", fn: "tickets", href: "/tickets", icon: "ticket", about: "tickets.intro" },
      { key: "community", fn: "community", href: "/community", icon: "board", about: "community.intro" },
      // Notices about content and statements of reasons (the portal's ADR 0332).
      {
        key: "moderation",
        fn: "moderation",
        href: "/moderation",
        icon: "report",
        about: "moderation.intro",
        tabs: { keys: NOTICE_QUEUES, of: "moderation.queues" },
      },
      // Organisations' own mascots (the portal's ADR 0370): read like the reports, removed by the administrators with a statement of reasons.
      {
        key: "organisationMascots",
        fn: "orgMascots",
        href: "/moderation/mascots",
        icon: "star",
        under: "/moderation",
        about: "orgMascots.intro",
      },
      { key: "privacy", fn: "privacy", href: "/privacy", icon: "shieldCheck", about: "privacy.intro" },
      {
        key: "retention",
        fn: "retention",
        href: "/privacy/retention",
        icon: "checklist",
        under: "/privacy",
        about: "retention.intro",
      },
      {
        key: "stuckErasures",
        fn: "privacyErasures",
        href: "/privacy/erasures",
        icon: "attention",
        under: "/privacy",
        about: "stuckErasures.intro",
      },
    ],
  },
  {
    group: "courses",
    icon: "book",
    pages: [
      { key: "kits", fn: "kits", href: "/kits", icon: "kit", about: "kits.intro" },
      { key: "kitJobs", fn: "kits", href: "/kits/jobs", icon: "cog", under: "/kits", about: "kits.jobs.allIntro" },
      {
        key: "kitSources",
        fn: "kits",
        href: "/kits/sources",
        icon: "checklist",
        under: "/kits",
        about: "kits.register.intro",
      },
      { key: "material", fn: "material", href: "/material", icon: "materials", about: "material.intro" },
      // The platform's Creative Space: its switch and trainers (the portal's ADR 0450).
      { key: "creative", fn: "creative", href: "/creative", icon: "star", about: "creative.intro" },
      {
        key: "knowledge",
        fn: "commons",
        href: "/knowledge",
        icon: "database",
        about: "knowledge.sources.intro",
        tabs: { keys: KNOWLEDGE_TABS, of: "knowledge.sources.tabs" },
      },
      {
        key: "knowledgeProviders",
        fn: "commons",
        href: "/knowledge/providers",
        icon: "plug",
        under: "/knowledge",
        about: "knowledge.providers.intro",
      },
      {
        key: "trustedSites",
        fn: "commons",
        href: "/knowledge/trust",
        icon: "shieldCheck",
        under: "/knowledge",
        about: "knowledge.trusted.intro",
      },
      {
        key: "glossary",
        fn: "commons",
        href: "/knowledge/terms",
        icon: "glossary",
        under: "/knowledge",
        about: "knowledge.glossary.intro",
      },
      {
        key: "webSearch",
        fn: "commons",
        href: "/web-search",
        icon: "search",
        about: "knowledge.search.intro",
        tabs: { keys: WEB_SEARCH_TABS, of: "knowledge.search.tabs" },
      },
    ],
  },
  {
    group: "ai",
    icon: "sparkle",
    pages: [
      { key: "aiConnections", fn: "ai", href: "/ai", icon: "sparkle", about: "ai.intro" },
      { key: "deepl", fn: "ai", href: "/ai/deepl", icon: "translate", about: "deepl.intro" },
      // The organisations' AI quotas: AI's and accounting's, who sees nothing else of AI (the owner, 29.11.2026).
      { key: "aiQuotas", fn: "organisations.aiQuota", href: "/ai/quotas", icon: "percent", about: "aiQuotas.intro" },
      {
        key: "liveProviders",
        fn: "liveProviders",
        href: "/ai/live-providers",
        icon: "scales",
        about: "liveProviders.intro",
      },
      // Only with the website's schema `site`: without it the API answers available: false.
      {
        key: "siteAssistant",
        fn: "siteAssistant",
        href: "/ai/website-assistant",
        icon: "chat",
        about: "siteAssistant.intro",
        needs: "site",
      },
    ],
  },
  {
    group: "finance",
    icon: "wallet",
    pages: [
      { key: "financeOverview", fn: "finance", href: "/finance", icon: "wallet", pin: true, about: "finance.intro" },
      { key: "payments", fn: "finance", href: "/finance/payments", icon: "payments", about: "payments.intro" },
      { key: "customers", fn: "finance", href: "/finance/customers", icon: "customers", about: "customers.intro" },
      // The paying accounts (ADR 0022); the free ones only as figures.
      { key: "learners", fn: "learners", href: "/learners", icon: "customers", about: "learners.intro" },
      {
        key: "organisationPlans",
        fn: "finance",
        href: "/finance/organisation-plans",
        icon: "plans",
        about: "orgPlans.intro",
      },
      {
        key: "addonInvoices",
        fn: "addonInvoices",
        href: "/finance/addon-invoices",
        icon: "report",
        about: "addonInvoices.intro",
      },
      { key: "premium", fn: "finance", href: "/finance/premium", icon: "star", about: "premium.intro" },
      // Locked records of erased accounts and organisations: the accounting role alone (the API's retention.ts).
      {
        key: "accountingArchive",
        fn: "accountingArchive",
        href: "/finance/archive",
        icon: "folder",
        about: "archive.intro",
      },
      { key: "vouchers", fn: "billing", href: "/finance/vouchers", icon: "voucher", about: "vouchers.intro" },
      { key: "pricing", fn: "billing", href: "/finance/pricing", icon: "pricing", about: "pricing.intro" },
      { key: "paymentProviders", fn: "finance", href: "/finance/providers", icon: "card", about: "providers.intro" },
      {
        key: "marketplace",
        fn: "marketplace",
        href: "/finance/marketplace",
        icon: "market",
        about: "marketplace.intro",
        tabs: { keys: MARKETPLACE_TABS, of: "marketplace.tabs" },
      },
      {
        key: "marketplaceBalances",
        fn: "marketplace",
        href: "/finance/marketplace/balances",
        icon: "balances",
        under: "/finance/marketplace",
        about: "balances.intro",
      },
      {
        key: "payoutRuns",
        fn: "marketplace",
        href: "/finance/marketplace/runs",
        icon: "runs",
        under: "/finance/marketplace",
        about: "payoutRuns.intro",
      },
      {
        key: "sellerReport",
        fn: "marketplace",
        href: "/finance/marketplace/seller-report",
        icon: "report",
        under: "/finance/marketplace",
        about: "sellerReport.intro",
      },
      {
        key: "taxRates",
        fn: "marketplace",
        href: "/finance/marketplace/tax-rates",
        icon: "percent",
        under: "/finance/marketplace",
        about: "taxRates.intro",
      },
    ],
  },
  {
    group: "team",
    icon: "team",
    pages: [{ key: "team", fn: "team", href: "/team", icon: "team", about: "team.intro" }],
  },
  // What happened: the console's own log by kind (admins, auditors), the platform log and jobs (all watchers), the rest.
  {
    group: "logs",
    icon: "log",
    pages: [
      { key: "consoleLog", fn: "logs", href: "/logs/console", icon: "log", pin: true, about: "logs.pages.all.intro" },
      { key: "changesLog", fn: "logs", href: "/logs/changes", icon: "sliders", about: "logs.pages.changes.intro" },
      { key: "signIns", fn: "logs", href: "/logs/sign-ins", icon: "person", about: "logs.pages.sign-ins.intro" },
      { key: "dataAccess", fn: "logs", href: "/logs/access", icon: "eye", about: "logs.pages.access.intro" },
      { key: "teamChanges", fn: "logs", href: "/logs/team", icon: "team", about: "logs.pages.team.intro" },
      { key: "mcpCalls", fn: "logs", href: "/logs/mcp", icon: "plug", about: "logs.pages.mcp.intro" },
      { key: "platformLog", fn: "watch", href: "/logs/platform", icon: "globe", about: "log.intro" },
      { key: "jobsLog", fn: "watch", href: "/logs/jobs", icon: "cog", about: "logs.pages.jobs.intro" },
      // When a whole AI chain of the platform failed (the portal's ADR 0547): for those who read the AI's usage.
      { key: "aiOutages", fn: "ai", href: "/logs/ai-outages", icon: "sparkle", about: "logs.pages.ai-outages.intro" },
      // The platform's errors by kind (ADR 0049) and every mail it tried (ADR 0050): the console log's readers.
      { key: "opsEvents", fn: "logs", href: "/logs/events", icon: "attention", about: "opsEvents.intro" },
      { key: "mailLog", fn: "logs", href: "/logs/mail", icon: "mail", about: "mailLog.intro" },
    ],
  },
];

/** The pages outside the menu that everyone signed in opens (the header's Help, the account menu's pages): found by the search too. */
export const OWN_PAGES: { key: "help" | "account" | "mcp"; href: string; icon: IconName; about: MessageKey }[] = [
  { key: "help", href: "/help", icon: "help", about: "help.intro" },
  { key: "account", href: "/account", icon: "person", about: "account.intro" },
  { key: "mcp", href: "/mcp", icon: "plug", about: "mcp.intro" },
];

/** A heading's id, as the handbook's renderer gives it (components/handbook.tsx): lower case, dashes. */
export const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[`*]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Every page of the menu and the header's own, with its address and its name as the menu shows it. */
export const menuPages = () => [
  ...GROUPS.flatMap((g) => g.pages).map((p) => ({ href: p.href, label: t(`pages.${p.key}` as MessageKey) })),
  // The header's own pages carry their names under shell.*, as its search shows them.
  ...OWN_PAGES.map((p) => ({ href: p.href, label: t(`shell.${p.key}`) })),
];

/**
 * Where the header's Help goes from a page: the handbook's section of that page (its `##` heading is the
 * page's name in the menu, menu-help.test.ts holds every page to it), or of the page it lies
 * under (/kits/<id> → Topic kits); the handbook's start elsewhere.
 */
export function helpFor(path: string): string {
  const page = menuPages()
    .filter((p) => p.href === path || (p.href !== "/" && path.startsWith(`${p.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0];
  return page && page.href !== "/help" ? `/help#${slug(page.label)}` : "/help";
}
