# Agent skills for the console

Skills that teach a platform team member's own AI assistant (Claude, Codex) how to work in the admin
console through its MCP server (`/api/mcp`). Team members download them on the page **MCP access**,
packed for their assistant and their platform roles (`src/agent-skills.ts`, ADR 0011).

- One folder per skill, in the [Agent Skills](https://agentskills.io/specification) format: `SKILL.md`
  with `name` (the folder's name) and `description` in its front matter.
- `{{product}}`, `{{consoleUrl}}` and `{{mcpUrl}}` are filled in when the package is made.
- Name a tool only as it is (`list_tickets`): `test/agent-skills.test.ts` fails when a skill names a
  tool that does not exist or that the skill's role may not use.
- `references/tools.md` of each skill is generated into the package; don't add one.
- English only, like the console.
