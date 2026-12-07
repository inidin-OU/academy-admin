/*
 * The operator's tasks that left the portal's pages (the portal's ADR 0450): the community's general
 * areas, reports and mutes (decisions as platform jobs), the platform's Creative Space, the lab's
 * reference authors, and who of the console's team is on a platform ticket (read by the portal from
 * `platform.ticket_assignments` and `platform.support_team`).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";
import { FakePortal } from "./portal-worker.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let portal: FakePortal;
const origin = config.origin;
let n = 0;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  portal = new FakePortal(sql).start();
});
afterAll(async () => {
  portal.stop();
  await app.close();
  await end();
});
beforeEach(() => portal.handlers.clear());

async function member(roles: Role[]) {
  const email = `tasks${++n}-${Date.now()}@example.test`;
  const { id, startPassword } = await new Auth(db.admin, config).createStaff(email, `Operator ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object) =>
    app.inject({
      method,
      url,
      headers: method === "GET" ? { cookie } : { cookie, origin },
      ...(payload ? { payload } : {}),
    });
  return { id, email, name: `Operator ${n}`, call };
}

/** A platform account; `secondStep`: with an authenticator app, which the roles the console gives need. */
async function platformAccount(secondStep = true) {
  const email = `learner${++n}-${Date.now()}@example.test`;
  const [a] = await sql<{ id: string }[]>`
    insert into accounts (email, name, password_hash, totp_secret, totp_enabled_at)
    values (${email}, 'Lea Learner', 'x', ${secondStep ? Buffer.from("secret") : null}, ${secondStep ? new Date() : null}) returning id`;
  return { id: a!.id, email };
}

describe("the community's general areas, reports and mutes", () => {
  it("makes and archives general areas, and decides reports as platform jobs", async () => {
    const support = await member(["support"]);
    const auditor = await member(["auditor"]);
    const made = await support.call("POST", "/api/community/areas", {
      title: `Area ${n}`,
      description: "For everyone",
    });
    expect(made.statusCode, made.body).toBe(201);
    const area = (made.json().areas as { id: string; title: string }[]).find((a) => a.title === `Area ${n}`)!;
    expect((await auditor.call("POST", "/api/community/areas", { title: "No" })).statusCode).toBe(403);
    const archived = await support.call("PATCH", `/api/community/areas/${area.id}`, { archived: true });
    expect((archived.json().areas as { id: string; archived: boolean }[]).find((a) => a.id === area.id)!.archived).toBe(
      true,
    );

    // A reported post in it.
    const author = await platformAccount(),
      reporter = await platformAccount();
    const [topic] = await sql<
      { id: string }[]
    >`insert into community_topics (area_id, author_id, title) values (${area.id}, ${author.id}, 'Spam') returning id`;
    const [post] = await sql<
      { id: string }[]
    >`insert into community_posts (topic_id, author_id, body) values (${topic!.id}, ${author.id}, 'Buy now') returning id`;
    const [report] = await sql<
      { id: string }[]
    >`insert into community_reports (post_id, reporter_id, reason) values (${post!.id}, ${reporter.id}, 'Spam') returning id`;
    const reports = (await auditor.call("GET", "/api/community/reports")).json().reports as { id: string }[];
    expect(reports.some((r) => r.id === report!.id)).toBe(true);

    expect(
      (
        await support.call("POST", `/api/community/reports/${report!.id}/resolve`, {
          outcome: "hidden",
          facts: "short",
        })
      ).json().error,
    ).toBe("reason_required");
    portal.on("community_report_resolve", () => ({
      result: { postId: post!.id, outcome: "hidden", statementId: null, notices: 0, reports: 1 },
    }));
    const decided = await support.call("POST", `/api/community/reports/${report!.id}/resolve`, {
      outcome: "hidden",
      facts: "Advertising is not allowed.",
    });
    expect(decided.statusCode, decided.body).toBe(200);
    expect(portal.seen.filter((j) => j.kind === "community_report_resolve").at(-1)).toMatchObject({
      payload: {
        reportId: report!.id,
        outcome: "hidden",
        facts: "Advertising is not allowed.",
        ground: "terms",
        rule: "",
      },
      requestedBy: support.email,
    });

    portal.on("community_mute", () => ({ error: "community_mute_team", detail: "a moderator" }));
    const mute = await support.call("POST", `/api/community/areas/${area.id}/mutes`, {
      accountId: author.id,
      days: 3,
      reason: "Spam",
    });
    expect(mute.json().error).toBe("community_mute_team");
    portal.on("community_post_remove", () => ({ result: { postId: post!.id, statementId: null } }));
    expect(
      (await support.call("POST", `/api/community/posts/${post!.id}/remove`, { reason: "Counterfeit goods again." }))
        .statusCode,
    ).toBe(200);
    expect(
      (await auditor.call("POST", `/api/community/posts/${post!.id}/remove`, { reason: "Counterfeit goods again." }))
        .statusCode,
    ).toBe(403);
  });
});

describe("the platform's Creative Space and the lab's reference authors", () => {
  it("switches Creative Space and names its trainers; a removed trainer loses their trainer memberships", async () => {
    const content = await member(["content"]);
    const support = await member(["support"]);
    const trainer = await platformAccount();
    expect((await content.call("PUT", "/api/creative/enabled", { enabled: true })).json()).toMatchObject({
      enabled: true,
    });
    expect((await support.call("PUT", "/api/creative/enabled", { enabled: false })).statusCode).toBe(403);
    expect((await content.call("POST", "/api/creative/trainers", { email: "nobody@example.test" })).json().error).toBe(
      "no_platform_account",
    );
    // Only with a second step (the portal's ADR 0450), for every role the console gives.
    const plain = await platformAccount(false);
    expect((await content.call("POST", "/api/creative/trainers", { email: plain.email })).json().error).toBe(
      "second_step_missing",
    );
    expect((await content.call("POST", "/api/lab/reference-authors", { email: plain.email })).json().error).toBe(
      "second_step_missing",
    );
    expect((await support.call("POST", "/api/community/moderators", { email: plain.email })).json().error).toBe(
      "second_step_missing",
    );
    const added = await content.call("POST", "/api/creative/trainers", { email: trainer.email });
    expect((added.json().trainers as { accountId: string }[]).map((x) => x.accountId)).toContain(trainer.id);
    const removed = await content.call("DELETE", `/api/creative/trainers/${trainer.id}`);
    expect((removed.json().trainers as { accountId: string }[]).map((x) => x.accountId)).not.toContain(trainer.id);
    await content.call("PUT", "/api/creative/enabled", { enabled: false });
  });

  it("names reference authors and lists their projects", async () => {
    const content = await member(["content"]);
    const author = await platformAccount();
    const added = await content.call("POST", "/api/lab/reference-authors", { email: author.email });
    expect(added.json().authors).toEqual(
      expect.arrayContaining([expect.objectContaining({ accountId: author.id, projects: 0 })]),
    );
    const [p] = await sql<
      { id: string }[]
    >`insert into lab_projects (account_id, title, language) values (${author.id}, 'Reference', 'python') returning id`;
    const projects = (await content.call("GET", "/api/lab/reference-projects")).json().projects as {
      id: string;
      author: string;
    }[];
    expect(projects.find((x) => x.id === p!.id)).toMatchObject({ author: "Lea Learner" });
    await content.call("DELETE", `/api/lab/reference-authors/${author.id}`);
    expect(
      ((await content.call("GET", "/api/lab/reference-projects")).json().projects as { id: string }[]).some(
        (x) => x.id === p!.id,
      ),
    ).toBe(false);
  });
});

describe("who of the console's team is on a platform ticket", () => {
  it("puts one of its administrators or support on it, for the portal to mail", async () => {
    const support = await member(["support"]);
    const content = await member(["content"]);
    const reporter = await platformAccount();
    const [t] = await sql<{ id: string }[]>`
      insert into support_tickets (reporter_account_id, queue, subject, category, priority) values (${reporter.id}, 'platform', 'Help', 'question', 'normal') returning id`;
    const assignees = (await support.call("GET", `/api/tickets/${t!.id}/assignees`)).json().assignees as {
      staffId: string;
    }[];
    expect(assignees.map((a) => a.staffId)).toContain(support.id);
    expect(assignees.map((a) => a.staffId)).not.toContain(content.id);
    expect((await support.call("PATCH", `/api/tickets/${t!.id}`, { assigneeId: content.id })).json().error).toBe(
      "not_assignable",
    );
    const on = (await support.call("PATCH", `/api/tickets/${t!.id}`, { assigneeId: support.id })).json().ticket;
    expect(on.assignee).toMatchObject({ staffId: support.id, name: support.name, email: support.email });
    // The ticket's log says someone is on it, without naming the team member (a null would read "Nobody is on it").
    const assignedEvents = (tk: { events: { kind: string; value: string | null }[] }) =>
      tk.events.filter((e) => e.kind === "assigned").map((e) => e.value);
    expect(assignedEvents(on)).toEqual(["platform"]);
    // What the portal reads, with its reader role's view.
    const [team] = await sql<
      { email: string }[]
    >`select email from platform.support_team where staff_id = ${support.id}`;
    expect(team!.email).toBe(support.email);
    expect(await sql`select 1 from platform.support_team where staff_id = ${content.id}`).toHaveLength(0);
    const [assigned] = await sql<
      { staffId: string }[]
    >`select staff_id from platform.ticket_assignments where ticket_id = ${t!.id}`;
    expect(assigned!.staffId).toBe(support.id);
    const off = (await support.call("PATCH", `/api/tickets/${t!.id}`, { assigneeId: null })).json().ticket;
    expect(off.assignee).toBeNull();
    expect(assignedEvents(off).sort()).toEqual([null, "platform"].sort());
  });
});
