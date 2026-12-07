/** The console's MCP tools, part 4 of 7, in the catalogue's order. */
import { z } from "zod";
import * as kits from "../kits.js";
import { confirm, empty, from, id, type ToolSpec } from "../mcp-tool-kit.js";
import { aiCost, withId, kit } from "./fields.js";

export const consoleTools4: ToolSpec[] = [
  {
    name: "rebuild_lab_environment",
    title: "Build a lab environment's image again",
    method: "POST",
    path: "/api/lab/environments/{id}/build",
    input: z.object({
      id: id("Lab environment"),
      force: z.boolean().default(false).describe("Also when the image is built (after the catalogue's recipe changed)"),
    }),
    description:
      "Queue the latest version's image to be built again by a lab node, after its build or smoke test failed (or, with force, when it is built).",
  },
  // Topic kits (ADR 0179): topics, competency graph, blocks with versions, module and project templates, the factory's jobs and the source register.
  // The portal's course factory does the AI work in its own workers; these tools queue, approve and stop it.
  {
    name: "list_topic_kits",
    title: "Topic kits",
    method: "GET",
    path: "/api/kits",
    input: empty,
    description:
      "The topic kits of the project courses: each topic with its runtime, how many competencies and blocks it has and how many blocks are approved.",
  },
  {
    name: "create_topic_kit",
    title: "Create a topic kit",
    method: "POST",
    path: "/api/kits",
    input: from(kits.CreateKitTopicRequest),
    description:
      "Create a topic kit (e.g. php): its key, title, the language base versions are written in, the code lab's language and the runtime new versions are written for.",
  },
  {
    name: "topic_kit",
    title: "A topic kit",
    method: "GET",
    path: "/api/kits/{id}",
    input: kit,
    description:
      "A topic kit in full: its competency graph (with the blocks teaching each), blocks with their versions and what each still lacks for approval, module templates with blocks placed before what they need, and project templates.",
  },
  {
    name: "update_topic_kit",
    title: "Change a topic kit",
    method: "PATCH",
    path: "/api/kits/{id}",
    input: from(kits.UpdateKitTopicRequest, { id: id("Topic kit") }),
    description:
      "Change a topic kit's title, description, code lab language, the runtime new versions are written for, or its platform lab environment (labEnvironmentId; null takes it away).",
  },
  {
    name: "archive_topic_kit",
    title: "Archive or restore a topic kit",
    method: "POST",
    path: "/api/kits/{id}/archive",
    input: from(kits.ArchiveKitTopicRequest, { id: id("Topic kit") }),
    description:
      "Archive a topic kit (it leaves the studio's list and stays as it is) or bring it back (archived: false).",
  },
  {
    name: "delete_topic_kit",
    title: "Delete a topic kit",
    method: "DELETE",
    path: "/api/kits/{id}",
    input: z.object({ id: id("Topic kit"), confirm }),
    dangerous: true,
    description:
      "Delete a topic kit with its design, blocks and their versions, projects, jobs and research; refused while one of its jobs works. It can't be undone.",
  },
  {
    name: "save_kit_competencies",
    title: "Save a topic's competency graph",
    method: "PUT",
    path: "/api/kits/{id}/competencies",
    input: from(kits.SaveKitCompetenciesRequest, { id: id("Topic kit") }),
    description:
      "Replace a topic's competency graph: observable competencies with level, proof and requirements (no circles). Keys stay stable; one left out goes unless a block or milestone uses it.",
  },
  {
    name: "save_kit_block",
    title: "Save a block",
    method: "PUT",
    path: "/api/kits/{id}/blocks/{key}",
    input: from(kits.SaveKitBlockRequest, { id: id("Topic kit"), key: kits.KitKey.describe("Block key") }),
    description:
      "Create or change a block of a topic: its title, target minutes and the competencies it teaches, practises or proves. Its content goes into versions.",
  },
  {
    name: "kit_block",
    title: "A block and its versions",
    method: "GET",
    path: "/api/kits/{id}/blocks/{key}",
    input: z.object({ id: id("Topic kit"), key: kits.KitKey.describe("Block key") }),
    description:
      "A block with its competencies and all its versions and variants, each with its state and what it lacks for approval.",
  },
  {
    name: "create_kit_version",
    title: "Write a new block version",
    method: "POST",
    path: "/api/kits/{id}/blocks/{key}/versions",
    input: from(kits.CreateKitVersionRequest, { id: id("Topic kit"), key: kits.KitKey.describe("Block key") }),
    description:
      "A new draft of a block: a base version (the next content version, for the topic's runtime) or a variant of a base version (short, practice, translation), with the block's full anatomy.",
  },
  {
    name: "kit_version",
    title: "A block version",
    method: "GET",
    path: "/api/kits/versions/{id}",
    input: withId("Block version"),
    description:
      "A block version with its text, examples, exercises, questions and claims, its checks (and whether each was made on the text as it is now) and what it lacks for approval.",
  },
  {
    name: "update_kit_version",
    title: "Change a block draft",
    method: "PUT",
    path: "/api/kits/versions/{id}",
    input: from(kits.UpdateKitVersionRequest, { id: id("Block version") }),
    description:
      "Replace a draft's text; its checks then count only once made again on the new text. Approved and blocked versions never change.",
  },
  {
    name: "delete_kit_version",
    title: "Delete a block draft",
    method: "DELETE",
    path: "/api/kits/versions/{id}",
    input: z.object({ id: id("Block version"), confirm }),
    dangerous: true,
    description: "Delete a draft that has no variants. Ask first.",
  },
  {
    name: "approve_kit_version",
    title: "Approve a block version",
    method: "POST",
    path: "/api/kits/versions/{id}/approve",
    input: withId("Block version"),
    description:
      "Approve a draft for every course of the topic: only when its examples ran, another provider reviewed it, its claims are proven and its security claims checked, all on the text as it is. Only on the reviewer's explicit decision.",
  },
  {
    name: "block_kit_version",
    title: "Block a block version",
    method: "POST",
    path: "/api/kits/versions/{id}/block",
    input: from(kits.BlockKitVersionRequest, { id: id("Block version"), confirm }),
    dangerous: true,
    description:
      "Block a version (and its variants) for a critical mistake, with the reason: it can't be pinned again and the courses using it show it as blocked. Returns those compositions. Ask first.",
  },
  {
    name: "save_kit_module",
    title: "Save a module template",
    method: "PUT",
    path: "/api/kits/{id}/modules/{key}",
    input: from(kits.SaveKitModuleRequest, { id: id("Topic kit"), key: kits.KitKey.describe("Module key") }),
    description: "Create or change a module template: blocks in order, its goal and its final task with tests.",
  },
  {
    name: "delete_kit_module",
    title: "Delete a module template",
    method: "DELETE",
    path: "/api/kits/{id}/modules/{key}",
    input: z.object({ id: id("Topic kit"), key: kits.KitKey.describe("Module key"), confirm }),
    dangerous: true,
    description: "Delete a module template (pinned courses keep their blocks). Ask first.",
  },
  {
    name: "save_kit_project",
    title: "Save a project template",
    method: "PUT",
    path: "/api/kits/{id}/projects/{key}",
    input: from(kits.SaveKitProjectRequest, { id: id("Topic kit"), key: kits.KitKey.describe("Project key") }),
    description:
      "Create or change a project template: spec, milestones with the competencies they bring in and their acceptance tests, and who wrote code and tests. A change takes back its approval.",
  },
  {
    name: "kit_project",
    title: "A project template",
    method: "GET",
    path: "/api/kits/{id}/projects/{key}",
    input: z.object({ id: id("Topic kit"), key: kits.KitKey.describe("Project key") }),
    description:
      "A project template with spec, milestones, tests, what it lacks for approval and its pinned compositions.",
  },
  {
    name: "approve_kit_project",
    title: "Approve a project template",
    method: "POST",
    path: "/api/kits/{id}/projects/{key}/approve",
    input: z.object({ id: id("Topic kit"), key: kits.KitKey.describe("Project key") }),
    description:
      "Approve a project template: every milestone has tests, written by another provider than the code. Only on the reviewer's explicit decision.",
  },
  {
    name: "start_kit_path",
    title: "Plan a person's project path",
    method: "POST",
    path: "/api/kits/{id}/paths",
    input: from(kits.StartKitPathRequest, { id: id("Topic kit"), aiCost }),
    description:
      "Plan the project part of a course for a person's project on a topic kit: the project understood and fitted to the lab, a testable specification, milestones laid on the competency graph (basics, electives), a project lesson per milestone with the files it writes, acceptance tests from the specification by another provider, then a project template of the kit whose milestones carry tests, lessons and reference states. Stops after each step in step mode. Spends the platform's AI budget up to the cap: ask first.",
  },
  {
    name: "kit_environment_from_design",
    title: "Give a topic its design's lab environment",
    method: "POST",
    path: "/api/kits/{id}/environment-from-design",
    input: kit,
    description:
      "Set the topic's lab environment to the one its design chose: the platform's environment with exactly that base and building blocks, or a new platform template made from it (the lab builds its image). Compositions made afterwards pin its version.",
  },
  {
    name: "compose_kit_course",
    title: "Pin a course composition",
    method: "POST",
    path: "/api/kits/{id}/projects/{key}/compositions",
    input: from(kits.ComposeKitCourseRequest, {
      id: id("Topic kit"),
      key: kits.KitKey.describe("Project key"),
      aiCost: aiCost.optional(),
    }).refine((v) => !v.translate || v.aiCost, {
      message: "translate spends DeepL and AI up to costCap: set aiCost",
      path: ["aiCost"],
    }),
    description:
      "Pin a course for a project template: blocks or modules as their newest approved versions (variant, language) and the milestones as they are now. With `language`, blocks default to their translations and the milestones' texts are pinned translated; with `translate` (and aiCost) a missing translation starts a job up to `costCap` euros that composes the course at its end. The new composition becomes current; the earlier stays.",
  },
  {
    name: "kit_composition",
    title: "A course composition",
    method: "GET",
    path: "/api/kits/compositions/{id}",
    input: withId("Composition"),
    description:
      "A pinned composition: its blocks with version and state, its milestones, the mandatory competencies nothing covers, and versions blocked since.",
  },
  {
    name: "start_kit_job",
    title: "Have the factory write or check a block",
    method: "POST",
    path: "/api/kits/{id}/blocks/{key}/jobs",
    input: from(kits.StartKitJobRequest, { id: id("Topic kit"), key: kits.KitKey.describe("Block key"), aiCost }),
    description:
      "Start the block factory on a block: write a new base version from the given official pages (or check an existing draft), run its code in the lab, have another provider review it, check its claims against their sources and its code for security, repairing what the checks find. Spends the platform's AI budget up to the cap, then waits; a person approves the draft.",
  },
  {
    name: "start_kit_jobs",
    title: "Have the factory write or check every open block",
    method: "POST",
    path: "/api/kits/{id}/jobs",
    input: from(kits.StartKitJobsRequest, { id: id("Topic kit"), aiCost }),
    description:
      "The next step for many blocks at once: write every block without a version, or check every draft with gaps a check can close. Each job has its own safety cap (default 5 €); the course's budget limits them together (portal ADR 0410). Blocks a job works on are left out. Gives the blocks started and skipped.",
  },
  {
    name: "kit_overview",
    title: "A course at a glance",
    method: "GET",
    path: "/api/kits/{id}/overview",
    input: kit,
    description:
      "Where a course of the factory stands: its phase (plan, sources, write, review, publish), the blocks being worked on now with their step, how many blocks are done, in line or failed, about how long the rest takes, what it spent against its budget, and what waits for a person.",
  },
  {
    name: "finish_kit_module",
    title: "Finish one module of a course",
    method: "POST",
    path: "/api/kits/{id}/modules/{key}/finish",
    input: z.object({ id: id("Topic kit"), key: kits.KitKey.describe("Module key"), confirm }),
    dangerous: true,
    description:
      "Has the factory finish one module first: writes its blocks without a version, runs failed ones again, lets stopped ones go on, checks drafts a check can fix, all first in line. Spends AI budget. Gaps only a person can close stay. Show it and ask first.",
  },
  {
    name: "kit_block_go_on",
    title: "Let one stopped block go on",
    method: "POST",
    path: "/api/kits/{id}/blocks/{key}/go-on",
    input: z.object({
      id: id("Topic kit"),
      key: kits.KitKey.describe("Block key"),
      more: z.number().min(0.5).max(20).describe("Euros more this block may spend"),
      confirm,
    }),
    dangerous: true,
    description:
      "A block stopped at its cost limit goes on with this much more of its own; the course's budget still applies. Show the amount and ask first.",
  },
  {
    name: "pause_kit",
    title: "Pause a course or let it go on",
    method: "PUT",
    path: "/api/kits/{id}/pause",
    input: from(kits.SetKitPausedRequest, { id: id("Topic kit") }),
    description:
      "paused true: the factory takes none of the course's jobs and a job at work stops before its next model call, keeping what it has. paused false: every job goes on where it stopped.",
  },
  {
    name: "set_kit_budget",
    title: "Set a course's budget",
    method: "PUT",
    path: "/api/kits/{id}/budget",
    input: from(kits.SetKitBudgetRequest, { id: id("Topic kit"), confirm }),
    dangerous: true,
    description:
      "Set what the whole course may spend on AI, over all its jobs (design, blocks, checks, translations). Raised, the jobs waiting at a cost limit go on and spend more. Show the amount and ask first.",
  },
  {
    name: "kit_jobs",
    title: "Block factory jobs",
    method: "GET",
    path: "/api/kits/{id}/jobs",
    input: kit,
    description:
      "The block factory's jobs of a topic, newest first: state, stage, cost, the model each task used, and their log.",
  },
  {
    name: "all_kit_jobs",
    title: "The course factory's jobs",
    method: "GET",
    path: "/api/kits/jobs",
    input: from(kits.JobsQuery, {
      status: z
        .enum(kits.JOB_FILTERS)
        .optional()
        .describe("A state, or active (queued, running or waiting); all when left out"),
    }),
    query: ["status"],
    description:
      "The newest 100 jobs of all the platform's topic kits (the console's view; per topic: kit_jobs), with their topic, state, stage, cost and log.",
  },
  {
    name: "kit_job",
    title: "A block factory job",
    method: "GET",
    path: "/api/kits/jobs/{id}",
    input: withId("Factory job"),
    description:
      "One job of the block factory: state, stage, cost against its cap, the model and cost of each task, and what each stage did.",
  },
  {
    name: "resume_kit_job",
    title: "Let a factory job go on",
    method: "POST",
    path: "/api/kits/jobs/{id}/resume",
    input: from(kits.ResumeKitJobRequest, { id: id("Factory job"), aiCost }),
    description:
      "Let a job waiting at its cost cap go on with a higher cap. Spends the platform's AI budget: ask first.",
  },
  {
    name: "start_kit_plan",
    title: "Have a course designed",
    method: "POST",
    path: "/api/kits/{id}/plan",
    input: from(kits.StartKitPlanRequest, { id: id("Topic kit"), aiCost }),
    description:
      "Design a course for a topic kit before anything is written: understand what is asked (the subject in its context), then learning objectives and the final assessment, structure (modules, blocks, contents, competencies, project), didactic design; another provider checks each stage right after it is made (what is asked, the goal, the structure, the modules, the didactic frame, then each module on its own), a finding sends only that stage or module back (at most three times; then a person decides), then into the kit. Any step can ask the research agent. In step mode (the default) it stops after each step for a person. Spends the platform's AI budget up to the cap: ask first.",
  },
  {
    name: "approve_kit_step",
    title: "Approve a factory step",
    method: "POST",
    path: "/api/kits/jobs/{id}/approve",
    input: withId("Factory job"),
    description:
      "Let a job waiting at a step (step mode) go on with the next one. Only on the person's explicit decision after they saw the step's result.",
  },
  {
    name: "return_kit_step",
    title: "Send a factory step back",
    method: "POST",
    path: "/api/kits/jobs/{id}/return",
    input: from(kits.ReturnKitStepRequest, { id: id("Factory job") }),
    description:
      "Send the step a job waits at back with what to change, in the person's words: a planning or writing step runs again with them, a block's check sends them to a repair.",
  },
  {
    name: "kit_research",
    title: "What the research agent found",
    method: "GET",
    path: "/api/kits/{id}/research",
    input: kit,
    description:
      "The research agent's questions and answers for a topic, newest first, with the step that asked and the sources with their words.",
  },
  {
    name: "kit_sources",
    title: "A topic's sources and catalogue",
    method: "GET",
    path: "/api/kits/{id}/sources",
    input: kit,
    description:
      "The sources a topic kit used, from the source register: address, licence and what it allows, who let it in and why, its rights, duties and cautions, its state at the monthly check, and the questions it answered; and the catalogue of the topic's approved blocks with what each statement rests on (a source or a model's check).",
  },
];
