/** Skills for a team member's own assistant (ADR 0011): the texts hold to the tools, the packages to the roles. */
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { SKILL_IDS, SKILL_ROLE, skillFiles, skillText, skillsFor } from "../src/agent-skills.js";
import { buildApp, routeAccess } from "../src/app.js";
import { Auth, ROLES, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db } from "../src/db.js";
import { routeOf, TOOLS } from "../src/mcp-tools.js";
import { allows } from "../src/permissions.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
let n = 0;

beforeAll(async () => {
  ({ db, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await app.close();
  await end();
});

const DIR = fileURLToPath(new URL("../agent-skills", import.meta.url));
const toolLike = /`([a-z][a-z0-9]*(?:_[a-z0-9]+)+)`/g;
const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

describe("the skill texts", () => {
  it("has a folder for each skill and nothing else", () => {
    const folders = readdirSync(DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    expect(folders).toEqual([...SKILL_IDS].sort());
  });

  it.each(SKILL_IDS)("%s has its name and a description", (id) => {
    const text = skillText(id);
    expect(/^---\nname: (.+)$/m.exec(text)?.[1]).toBe(id);
    const description = /^description: (.+)$/m.exec(text)?.[1] ?? "";
    expect(description.length).toBeGreaterThan(40);
    expect(description.length).toBeLessThan(900);
    expect(description).not.toMatch(/[<>]/);
  });

  it.each(SKILL_IDS)("%s names only tools that exist and that its role may use", (id) => {
    const routes = routeAccess.get(app)!;
    const named = [...skillText(id).matchAll(toolLike)].map((m) => m[1]!);
    expect(
      named.filter((name) => !BY_NAME.has(name)),
      "unknown tools",
    ).toEqual([]);
    const role = SKILL_ROLE[id];
    const who: Role[] = role ? [role] : [...ROLES];
    const closed = named.filter((name) => {
      const access = routes.get(routeOf(BY_NAME.get(name)!));
      return !access || !who.some((r) => allows([r], access));
    });
    expect(closed, "tools the skill's role may not use").toEqual([]);
  });

  it("leaves no placeholder in a package", () => {
    const ctx = { product: "Example Academy", consoleUrl: "https://admin.example.test", mcpUrl: "https://x/api/mcp" };
    for (const id of SKILL_IDS)
      for (const f of skillFiles(id, ctx, routeAccess.get(app)!)) expect(f.data, f.path).not.toContain("{{");
  });
});

describe("who gets which skill", () => {
  it("gives each role its own skill and the basics", () => {
    for (const role of ROLES.filter((r) => r !== "admin"))
      expect(skillsFor([role])).toEqual(["console-basics", `console-${role}`]);
  });
  it("gives administrators every area's skill but the auditor's and the reviewer's", () => {
    expect(skillsFor(["admin"])).toEqual([
      "console-basics",
      "console-admin",
      "console-operations",
      "console-ai",
      "console-support",
      "console-content",
      "console-accounting",
    ]);
  });
});

async function member(roles: Role[]) {
  const email = `skills${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return (url: string) => app.inject({ method: "GET", url, headers: { cookie } });
}

describe("the download", () => {
  it("lists a support member's skills and packs them for Claude with the token from the environment", async () => {
    const get = await member(["support"]);
    const list = await get("/api/mcp/skills");
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().skills).toEqual(["console-basics", "console-support"]);
    expect(list.json().mcpUrl).toBe(`${origin}/api/mcp`);
    const res = await get("/api/mcp/skills/claude");
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    const body = res.rawPayload.toString("utf8");
    expect(body).toContain("academy-admin/.claude-plugin/plugin.json");
    expect(body).toContain("academy-admin/skills/console-support/references/tools.md");
    expect(body).toContain("Bearer ${ACADEMY_CONSOLE_TOKEN}");
    expect(body).not.toMatch(/iam_[A-Za-z0-9]{8}/);
    expect(body).not.toContain("console-accounting/SKILL.md");
  });

  it("packs the skills for Codex with the server each needs", async () => {
    const get = await member(["accounting"]);
    const body = (await get("/api/mcp/skills/codex")).rawPayload.toString("utf8");
    expect(body).toContain("academy-admin-codex/skills/console-accounting/agents/openai.yaml");
    expect(body).toContain('bearer_token_env_var = "ACADEMY_CONSOLE_TOKEN"');
  });

  it("refuses without sign-in and for an unknown assistant", async () => {
    expect((await app.inject({ method: "GET", url: "/api/mcp/skills" })).statusCode).toBe(401);
    const get = await member(["auditor"]);
    expect((await get("/api/mcp/skills/other")).statusCode).toBe(400);
  });
});
