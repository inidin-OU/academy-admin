import * as operations from "./operations.js";
import { LabPolicy, OrganisationDefaults, PublicCatalog, SourceAgent } from "./operator-settings.js";
import { confirm, empty, from, NO_SECRETS, type ToolSpec } from "./mcp-tool-kit.js";

/** The tools of Operations → Settings (the rules are mcp-tools.ts's). */
export const SETTINGS_TOOLS: readonly ToolSpec[] = [
  {
    name: "platform_settings",
    title: "Platform sign-in settings",
    method: "GET",
    path: "/api/settings",
    input: empty,
    description:
      "Portal-wide sign-in and sign-up settings: organisations and students signing up themselves, email links, passkeys, Google/Microsoft/GitHub sign-in, two-step sign-in for administrators, organisations' own sign-in, the minors' assessment, the limits per visit for guests from other learning platforms (AI questions, read-aloud minutes), and how many material kit topics and versions AI agents may create per organisation in 24 hours.",
  },
  {
    name: "save_platform_settings",
    title: "Change platform sign-in settings",
    method: "PUT",
    path: "/api/settings",
    input: from(operations.Settings, { confirm }),
    dangerous: true,
    description:
      "Change portal-wide sign-in and sign-up settings (only the fields given). They apply to everyone on the platform at once. Show the change and ask first.",
  },
  {
    name: "knowledge_file_limits",
    title: "Limits for files of knowledge sources",
    method: "GET",
    path: "/api/settings/knowledge-files",
    input: empty,
    description:
      "What a file an organisation's knowledge source sends may be before the portal reads it: largest file (MB), what an Office file may unpack to (MB) and how many parts it may have, how many pixels a picture may have (millions), how many pictures of one document the organisation's model describes, how many minutes a recording may run, and how many files and MB one upload in the browser takes at once. Answers the limits in use and the defaults.",
  },
  {
    name: "save_knowledge_file_limits",
    title: "Change the limits for files of knowledge sources",
    method: "PUT",
    path: "/api/settings/knowledge-files",
    input: from(operations.KnowledgeFiles, { confirm }),
    dangerous: true,
    description:
      "Set all eight limits for files of knowledge sources. The portal reads them within half a minute; files past them are refused. The file size never goes above the portal server's own ceiling. Show the change and ask first.",
  },
  {
    name: "course_factory_workers",
    title: "How many course factory jobs run at once",
    method: "GET",
    path: "/api/settings/course-factory",
    input: empty,
    description:
      "How many jobs of the course factory run at the same time (1 to 4), and the default. The portal never runs more than its server allows.",
  },
  {
    name: "save_course_factory_workers",
    title: "Change how many course factory jobs run at once",
    method: "PUT",
    path: "/api/settings/course-factory",
    input: from(operations.CourseFactory, { confirm }),
    dangerous: true,
    description:
      "Set how many jobs of the course factory run at the same time (1 to 4). More finish a topic sooner, with more calls to the AI providers at once. The portal reads it within half a minute. Show the change and ask first.",
  },
  {
    name: "source_agent_budgets",
    title: "The source agent's monthly budgets",
    method: "GET",
    path: "/api/settings/source-agent",
    input: empty,
    description:
      "Whether the topic kits' source agent is on, and what its verify jobs (sources for a topic's statements) and its scout jobs (topics it looks at on its own) may spend a month on the platform's AI, in euros; with the defaults.",
  },
  {
    name: "save_source_agent_budgets",
    title: "Change the source agent's monthly budgets",
    method: "PUT",
    path: "/api/settings/source-agent",
    input: from(SourceAgent, { confirm }),
    dangerous: true,
    description:
      "Switch the source agent on or off and set what its verify and scout jobs may spend a month (0 to 1000 euros each). It spends the platform's AI budget; the portal reads it within a minute. Show the change and ask first.",
  },
  {
    name: "organisation_default_limits",
    title: "Organisations' default limits",
    method: "GET",
    path: "/api/settings/organisation-defaults",
    input: empty,
    description:
      "What an organisation gets unless it is given its own: AI tokens a day, AI requests per person and minute, knowledge documents held, MB of their passages and files read a day; with the defaults.",
  },
  {
    name: "save_organisation_default_limits",
    title: "Change the organisations' default limits",
    method: "PUT",
    path: "/api/settings/organisation-defaults",
    input: from(OrganisationDefaults, { confirm }),
    dangerous: true,
    description:
      "Set all five default limits of organisations without their own (whole numbers from 1). They apply to every such organisation within a minute. Show the change and ask first.",
  },
  {
    name: "lab_policy",
    title: "The lab policy",
    method: "GET",
    path: "/api/settings/lab-policy",
    input: empty,
    description:
      "Whether free learners may run code (true, false, or auto: once a remote node of the shared pool is up, and then only there), and how many runs a person may start in 24 hours and have at once; with the defaults.",
  },
  {
    name: "save_lab_policy",
    title: "Change the lab policy",
    method: "PUT",
    path: "/api/settings/lab-policy",
    input: from(LabPolicy, { confirm }),
    dangerous: true,
    description:
      "Set whether free learners may run code (true lets their code run on the platform's own server too) and the runs per person. The portal applies it within a minute. Show the change and ask first.",
  },
  {
    name: "public_catalog_organisation",
    title: "The public catalogue's organisation",
    method: "GET",
    path: "/api/settings/public-catalog",
    input: empty,
    description:
      "Whose public courses the portal's start page and catalogue show: one organisation's address name, or null for every organisation's.",
  },
  {
    name: "save_public_catalog_organisation",
    title: "Change the public catalogue's organisation",
    method: "PUT",
    path: "/api/settings/public-catalog",
    input: from(PublicCatalog, { confirm }),
    dangerous: true,
    description:
      "Set whose public courses the portal's start page and catalogue show: an existing organisation's address name, or null for every organisation's. Everyone visiting the portal sees the change within a minute. Show the change and ask first.",
  },
  {
    name: "platform_sign_in_apps",
    title: "The platform's sign-in apps",
    method: "GET",
    path: "/api/settings/sign-in-apps",
    input: empty,
    description: `Whether the platform's apps at Google, Microsoft and GitHub are set up, with their client ids, Microsoft's directory and the return address to enter at each provider. The switches that let people sign in with them are platform_settings. ${NO_SECRETS}`,
  },
];
