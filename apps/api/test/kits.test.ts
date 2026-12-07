// Topic kits in the console, first part: who may do what, making and changing a kit, the course at a glance with
// its budget and pause, finishing a module, the jobs in the portal worker's shape, an organisation's kit kept out
// of reach, the MCP tools, and the factory's money figures. The versions (approval, claims, a thinner version, the
// draft course) are in kits-versions.test.ts; the set-up (app, database, helpers) is in kits-setup.ts.
import { describe, expect, it } from "vitest";
import { JOB_SAFETY_EUR, jobSafety } from "../src/kits-overview.js";
import { app, claimable, member, sql, topicWithBlock, useKitsApp } from "./kits-setup.js";

useKitsApp();

describe("topic kits", () => {
  it("let content write, reviewers and auditors read, and support nothing", async () => {
    const content = await member(["content"]);
    const reviewer = await member(["reviewer"]);
    const auditor = await member(["auditor"]);
    const support = await member(["support"]);
    const { id } = await topicWithBlock(content);

    expect((await reviewer.get("/api/kits")).statusCode).toBe(200);
    expect((await reviewer.get(`/api/kits/${id}`)).statusCode).toBe(200);
    expect((await auditor.get(`/api/kits/${id}/jobs`)).statusCode).toBe(200);
    expect((await auditor.get("/api/kits/jobs")).statusCode).toBe(200);
    expect((await support.get("/api/kits")).statusCode).toBe(403);
    expect((await support.get(`/api/kits/${id}`)).statusCode).toBe(403);
    // Reviewers decide on versions but change nothing in a kit; auditors only read.
    expect((await reviewer.patch(`/api/kits/${id}`, { title: "Changed" })).statusCode).toBe(403);
    expect((await reviewer.post("/api/kits", { key: "x-1", title: "No" })).statusCode).toBe(403);
    expect((await auditor.post(`/api/kits/${id}/archive`, { archived: true })).statusCode).toBe(403);
    expect((await support.post(`/api/kits/${id}/plan`, { goal: "g", audience: "a" })).statusCode).toBe(403);
  }, 60_000);

  it("are created and changed, and refuse a taken key and a broken graph", async () => {
    const content = await member(["content"]);
    const { id, key } = await topicWithBlock(content);
    const again = await content.post("/api/kits", { key, title: "Twice" });
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe("kit_key_taken");

    const changed = await content.patch(`/api/kits/${id}`, { title: "PHP for beginners", sourcesOnly: true });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json().topic).toMatchObject({
      title: "PHP for beginners",
      workPath: "public",
      sourcesOnly: true,
      blocks: 1,
      competencies: 1,
    });
    const cycle = await content.put(`/api/kits/${id}/competencies`, {
      competencies: [
        { key: "a", title: "A", observable: "a", level: "beginner", evidence: "a", requires: ["b"] },
        { key: "b", title: "B", observable: "b", level: "beginner", evidence: "b", requires: ["a"] },
      ],
    });
    expect(cycle.json().error).toBe("kit_graph_invalid");
    // Still used by the block: kept, and the error names it.
    const inUse = await content.put(`/api/kits/${id}/competencies`, { competencies: [] });
    expect(inUse.statusCode).toBe(409);
    expect(inUse.json()).toMatchObject({ error: "kit_competency_in_use", keys: ["echo"] });

    const mod = await content.put(`/api/kits/${id}/modules/start`, {
      title: "Start",
      goal: "A page",
      blocks: ["first-page"],
      finalTask: { title: "Page", task: "Make one" },
    });
    expect(mod.statusCode, mod.body).toBe(200);
    expect(mod.json().topic.modules[0]).toMatchObject({ key: "start", blocks: ["first-page"], orderGaps: [] });
    expect((await content.post(`/api/kits/${id}/archive`, { archived: true })).json().topic.archivedAt).not.toBeNull();
    expect((await content.post(`/api/kits/${id}/archive`, { archived: false })).json().topic.archivedAt).toBeNull();

    const audit = await sql<
      { action: string }[]
    >`select action from admin.audit where staff_id = ${content.id} order by id`;
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        "kit_topic_created",
        "kit_topic_changed",
        "kit_module_saved",
        "kit_topic_archived",
        "kit_topic_restored",
      ]),
    );
    const [row] = await sql<
      { createdBy: string | null; tenantId: string | null }[]
    >`select created_by, tenant_id from kit_topics where id = ${id}`;
    expect(row).toEqual({ createdBy: null, tenantId: null });
  }, 60_000);

  it("show a course at a glance and keep one budget for the whole course (portal ADR 0410)", async () => {
    const content = await member(["content"]);
    const auditor = await member(["auditor"]);
    const { id } = await topicWithBlock(content);
    let o = (await auditor.get(`/api/kits/${id}/overview`)).json().overview;
    expect(o).toMatchObject({ total: 1, budget: null, spent: 0, counts: { notStarted: 1 } });
    expect(o.modules[0].blocks[0]).toMatchObject({ key: "first-page", number: "1.1", state: "notStarted" });
    // What a block costs about: the portal's kept estimate for the platform (its ADR 0418), when there is one.
    await sql`delete from platform.ai_cost_estimates where tenant_id is null`;
    expect((await auditor.get(`/api/kits/${id}/overview`)).json().overview.blockEstimate).toBeNull();
    await sql`insert into platform.ai_cost_estimates (tenant_id, kind, eur, detail) values (null, 'kit_block', 0.84, ${sql.json({ basis: "history", complete: true } as never)})`;
    expect((await auditor.get(`/api/kits/${id}/overview`)).json().overview.blockEstimate).toMatchObject({
      eur: 0.84,
      rough: false,
      complete: true,
    });
    await sql`delete from platform.ai_cost_estimates where tenant_id is null`;

    // Writing: in line, then at work on its second step.
    const job = (await content.post(`/api/kits/${id}/blocks/first-page/jobs`, { kind: "write", costCap: 7 })).json()
      .job;
    expect(job.costCap).toBe(7);
    o = (await content.get(`/api/kits/${id}/overview`)).json().overview;
    expect(o.phase).not.toBe("publish");
    expect(o.modules[0].blocks[0]).toMatchObject({ state: "inLine" });
    expect(o.modules[0].blocks[0].position).toBeGreaterThan(0);
    await sql`update kit_jobs set status = 'running', stage = 'write', cost_eur = 1.2, locked_until = now() + interval '15 minutes' where id = ${job.id}`;
    o = (await content.get(`/api/kits/${id}/overview`)).json().overview;
    expect(o.now).toEqual([
      { jobId: job.id, number: "1.1", title: expect.any(String), stage: "write", step: 3, steps: 9 },
    ]);
    expect(o.spent).toBe(1.2);
    // What the block and its module cost, over all its jobs; the course's own work apart.
    expect(o.modules[0].blocks[0].cost).toBe(1.2);
    expect(o.modules[0].cost).toBe(1.2);
    expect(o.courseWideCost).toBe(0);

    // At a cost limit: stopped, until a higher budget lets it go on.
    await sql`update kit_jobs set status = 'waiting', wait_reason = 'cost', locked_until = null where id = ${job.id}`;
    o = (await content.get(`/api/kits/${id}/overview`)).json().overview;
    expect(o.todo.stopped).toEqual([{ number: "1.1", title: expect.any(String), jobId: job.id }]);
    expect((await auditor.put(`/api/kits/${id}/budget`, { budget: 50 })).statusCode).toBe(403);
    expect((await content.put(`/api/kits/${id}/budget`, { budget: 0 })).statusCode).toBe(400);
    const set = (await content.put(`/api/kits/${id}/budget`, { budget: 50 })).json();
    expect(set).toMatchObject({ resumed: 1, overview: { budget: 50, spent: 1.2 } });
    const [row] = await sql<
      { status: string; costCapEur: string }[]
    >`select status, cost_cap_eur from kit_jobs where id = ${job.id}`;
    expect(row!.status).toBe("queued");
    expect(Number(row!.costCapEur)).toBeGreaterThanOrEqual(7);
    // Lowered, though with room left, nothing that waits goes on: only a raise does.
    await sql`update kit_jobs set status = 'waiting', wait_reason = 'cost' where id = ${job.id}`;
    expect((await content.put(`/api/kits/${id}/budget`, { budget: 40 })).json()).toMatchObject({
      resumed: 0,
      overview: { budget: 40 },
    });
    expect((await sql<{ status: string }[]>`select status from kit_jobs where id = ${job.id}`)[0]!.status).toBe(
      "waiting",
    );
    // A budget already spent lets nothing go on.
    await sql`update kit_jobs set status = 'waiting', wait_reason = 'cost' where id = ${job.id}`;
    expect((await content.put(`/api/kits/${id}/budget`, { budget: 1 })).json()).toMatchObject({
      resumed: 0,
      overview: { todo: { budgetUsed: true } },
    });

    // Paused, the worker takes none of the course's jobs and nothing hangs; resumed, it does again (portal ADR 0411).
    await content.put(`/api/kits/${id}/budget`, { budget: 50 });
    expect(await claimable()).toContain(job.id);
    expect((await auditor.put(`/api/kits/${id}/pause`, { paused: true })).statusCode).toBe(403);
    const paused = (await content.put(`/api/kits/${id}/pause`, { paused: true })).json().overview;
    expect(paused.pausedAt).toEqual(expect.any(String));
    const [topic] = await sql<{ pausedAt: Date | null }[]>`select paused_at from kit_topics where id = ${id}`;
    expect(topic!.pausedAt).not.toBeNull();
    await sql`update kit_jobs set run_after = now() - interval '10 minutes' where id = ${job.id}`;
    expect((await content.get(`/api/kits/jobs/${job.id}`)).json().job.stuck).toBe(false);
    expect((await content.put(`/api/kits/${id}/pause`, { paused: false })).json().overview.pausedAt).toBeNull();
    await sql`update kit_jobs set status = 'cancelled', finished_at = now() where id = ${job.id}`;
  }, 60_000);

  it("finish one module first, and let one stopped block go on with more of its own", async () => {
    const content = await member(["content"]);
    const auditor = await member(["auditor"]);
    const { id } = await topicWithBlock(content);
    await content.put(`/api/kits/${id}/modules/start`, {
      title: "Start",
      goal: "A page",
      blocks: ["first-page"],
      finalTask: { title: "Page", task: "Make one" },
    });
    expect((await auditor.post(`/api/kits/${id}/modules/start/finish`, {})).statusCode).toBe(403);
    expect((await content.post(`/api/kits/${id}/modules/nothing/finish`, {})).statusCode).toBe(404);
    const finished = await content.post(`/api/kits/${id}/modules/start/finish`, {});
    expect(finished.statusCode, finished.body).toBe(200);
    expect(finished.json().done).toMatchObject({ started: 1, ready: 0, forYou: 0 });
    const [job] = await sql<{ id: string; kind: string; firstInLine: boolean }[]>`
      select id, kind, run_after < now() - interval '1 hour' as first_in_line from kit_jobs where topic_id = ${id}`;
    expect(job).toMatchObject({ kind: "write", firstInLine: true });
    // Asked again while it is in line: nothing new starts.
    expect((await content.post(`/api/kits/${id}/modules/start/finish`, {})).json().done).toMatchObject({
      started: 0,
      working: 1,
    });

    // Stopped at its own limit: only this block gets more.
    await sql`update kit_jobs set status = 'waiting', wait_reason = 'cost', cost_eur = 4.5, cost_cap_eur = 5 where id = ${job!.id}`;
    const o = (await content.get(`/api/kits/${id}/overview`)).json().overview;
    expect(o.modules[0].blocks[0]).toMatchObject({ state: "stopped", jobSpent: 4.5, jobCap: 5 });
    expect((await auditor.post(`/api/kits/${id}/blocks/first-page/go-on`, { more: 3 })).statusCode).toBe(403);
    expect((await content.post(`/api/kits/${id}/blocks/first-page/go-on`, { more: 3 })).statusCode).toBe(200);
    const [after] = await sql<
      { status: string; costCapEur: string }[]
    >`select status, cost_cap_eur from kit_jobs where id = ${job!.id}`;
    expect(after).toMatchObject({ status: "queued" });
    expect(Number(after!.costCapEur)).toBe(7.5);
    expect((await content.post(`/api/kits/${id}/blocks/first-page/go-on`, { more: 3 })).json().error).toBe(
      "kit_block_not_stopped",
    );
    // With the course's budget used up, the budget comes first.
    await sql`update kit_jobs set status = 'waiting', wait_reason = 'cost' where id = ${job!.id}`;
    await content.put(`/api/kits/${id}/budget`, { budget: 1 });
    expect((await content.post(`/api/kits/${id}/blocks/first-page/go-on`, { more: 3 })).json().error).toBe(
      "kit_budget_used",
    );
    // Nor does finishing the module start or let anything go on then.
    expect((await content.post(`/api/kits/${id}/modules/start/finish`, {})).json().error).toBe("kit_budget_used");
    await sql`update kit_jobs set status = 'cancelled', finished_at = now() where id = ${job!.id}`;
  }, 60_000);

  it("queue, cancel and retry jobs in the shape the portal's worker claims", async () => {
    const content = await member(["content"]);
    const { id } = await topicWithBlock(content);
    const started = await content.post(`/api/kits/${id}/blocks/first-page/jobs`, {
      kind: "write",
      sourceUrls: ["https://www.php.net/manual/en/tutorial.firstpage.php"],
      costCap: 1.5,
    });
    expect(started.statusCode, started.body).toBe(201);
    const job = started.json().job;
    expect(job).toMatchObject({
      kind: "write",
      status: "queued",
      stage: "sources",
      costCap: 1.5,
      blockKey: "first-page",
    });
    const [row] = await sql<
      { state: object; createdBy: string | null; lockedUntil: Date | null }[]
    >`select state, created_by, locked_until from kit_jobs where id = ${job.id}`;
    expect(row).toMatchObject({
      state: { sourceUrls: ["https://www.php.net/manual/en/tutorial.firstpage.php"], notes: "" },
      createdBy: null,
      lockedUntil: null,
    });
    expect(await claimable()).toContain(job.id);
    expect((await content.post(`/api/kits/${id}/blocks/first-page/jobs`, { kind: "write" })).json().error).toBe(
      "kit_job_running",
    );

    // The worker took it: cancelling frees it and it is never claimed again.
    await sql`update kit_jobs set status = 'running', locked_until = now() + interval '15 minutes' where id = ${job.id}`;
    const cancelled = await content.post(`/api/kits/jobs/${job.id}/cancel`);
    expect(cancelled.json().job.status).toBe("cancelled");
    expect(await claimable()).not.toContain(job.id);
    expect((await content.post(`/api/kits/jobs/${job.id}/cancel`)).json().error).toBe("kit_job_finished");

    const retried = await content.post(`/api/kits/jobs/${job.id}/retry`);
    expect(retried.statusCode, retried.body).toBe(200);
    expect(retried.json().job).toMatchObject({ status: "queued", attempts: 0, error: null, finishedAt: null });
    expect(retried.json().job.log.at(-1).note).toBe("started again by a person");
    expect(await claimable()).toContain(job.id);

    // Due for long: it hangs only while no worker is at any job; one at work makes it wait its turn.
    await sql`update kit_jobs set run_after = now() - interval '10 minutes' where id = ${job.id}`;
    expect((await content.get(`/api/kits/jobs/${job.id}`)).json().job.stuck).toBe(true);
    const [busy] = await sql<{ id: string }[]>`
      insert into kit_jobs (topic_id, kind, status, stage, state, cost_cap_eur, locked_until) values (${id}, 'scout', 'running', 'scout', '{}'::jsonb, 1, now() + interval '5 minutes') returning id
    `;
    expect((await content.get(`/api/kits/jobs/${job.id}`)).json().job.stuck).toBe(false);
    await sql`delete from kit_jobs where id = ${busy!.id}`;

    // Waiting at its cap: goes on with a higher one. At a step: approved or sent back.
    await sql`update kit_jobs set status = 'waiting', wait_reason = 'cost', cost_eur = 1.2 where id = ${job.id}`;
    expect((await content.post(`/api/kits/jobs/${job.id}/resume`, { costCap: 1 })).statusCode).toBe(400);
    expect((await content.post(`/api/kits/jobs/${job.id}/resume`, { costCap: 3 })).json().job).toMatchObject({
      status: "queued",
      costCap: 3,
    });
    await sql`update kit_jobs set status = 'waiting', wait_reason = 'step', output = ${sql.json({ stage: "review", returnTo: "repair", data: {} })} where id = ${job.id}`;
    const back = await content.post(`/api/kits/jobs/${job.id}/return`, { feedback: "Explain echo first." });
    expect(back.json().job).toMatchObject({ status: "queued", stage: "repair" });
    const [st] = await sql<
      { state: { feedback: string; fix: { from: string } } }[]
    >`select state from kit_jobs where id = ${job.id}`;
    expect(st!.state).toMatchObject({ feedback: "Explain echo first.", fix: { from: "review" } });

    // A plan job and its step approval.
    const plan = await content.post(`/api/kits/${id}/plan`, { goal: "Build pages with PHP", audience: "Beginners" });
    expect(plan.json().job).toMatchObject({ kind: "plan", status: "queued", stage: "understand", stepwise: true });
    await sql`update kit_jobs set status = 'waiting', wait_reason = 'step', output = ${sql.json({ stage: "understand", returnTo: "understand", data: {} })} where id = ${plan.json().job.id}`;
    expect((await content.post(`/api/kits/jobs/${plan.json().job.id}/approve`)).json().job.status).toBe("queued");
    expect((await content.get("/api/kits/jobs?status=active")).json().jobs.map((j: { id: string }) => j.id)).toEqual(
      expect.arrayContaining([job.id, plan.json().job.id]),
    );

    // Deleting waits until no job works on the topic.
    expect((await content.del(`/api/kits/${id}`)).json().error).toBe("kit_topic_busy");
  }, 60_000);

  it("keep an organisation's kit out of reach", async () => {
    const admin = await member(["admin"]);
    const [org] = await sql<
      { id: string }[]
    >`insert into tenants (slug, name) values (${`kit-org-${Date.now()}`}, 'Org with kits') returning id`;
    const [topic] = await sql<{ id: string }[]>`
      insert into kit_topics (key, title, language, tenant_id, work_path) values ('internal', 'Internal kit', 'en', ${org!.id}, 'org_internal') returning id`;
    const [job] = await sql<
      { id: string }[]
    >`insert into kit_jobs (topic_id, kind, stage, state, cost_cap_eur) values (${topic!.id}, 'plan', 'understand', '{}'::jsonb, 5) returning id`;
    const [source] = await sql<
      { id: string }[]
    >`insert into kit_sources (url, host, tenant_id) values (${`https://intranet.example/${Date.now()}`}, 'intranet.example', ${org!.id}) returning id`;

    expect(((await admin.get("/api/kits")).json().topics as { id: string }[]).some((x) => x.id === topic!.id)).toBe(
      false,
    );
    for (const url of [
      `/api/kits/${topic!.id}`,
      `/api/kits/${topic!.id}/jobs`,
      `/api/kits/${topic!.id}/sources`,
      `/api/kits/${topic!.id}/translations`,
      `/api/kits/jobs/${job!.id}`,
    ]) {
      expect((await admin.get(url)).statusCode, url).toBe(404);
    }
    expect((await admin.patch(`/api/kits/${topic!.id}`, { title: "Mine now" })).statusCode).toBe(404);
    expect((await admin.del(`/api/kits/${topic!.id}`)).statusCode).toBe(404);
    expect((await admin.post(`/api/kits/jobs/${job!.id}/cancel`)).statusCode).toBe(404);
    expect((await admin.post(`/api/kits/sources/${source!.id}/withdraw`)).statusCode).toBe(404);
    expect(((await admin.get("/api/kits/jobs")).json().jobs as { id: string }[]).some((x) => x.id === job!.id)).toBe(
      false,
    );
    expect(
      ((await admin.get("/api/kits/sources")).json().sources as { id: string }[]).some((x) => x.id === source!.id),
    ).toBe(false);
    const [still] = await sql<
      { title: string; status: string }[]
    >`select t.title, j.status from kit_topics t join kit_jobs j on j.topic_id = t.id where t.id = ${topic!.id}`;
    expect(still).toEqual({ title: "Internal kit", status: "queued" });
  }, 60_000);

  it("are tools for the roles their routes let in", async () => {
    let id = 0;
    const tools = async (token: string) => {
      const res = await app.inject({
        method: "POST",
        url: "/api/mcp",
        headers: { authorization: `Bearer ${token}` },
        payload: { jsonrpc: "2.0", id: ++id, method: "tools/list" },
      });
      return (res.json().result.tools as { name: string }[]).map((x) => x.name);
    };
    const content = await member(["content"]);
    const token = await content.token("write");
    const listed = await tools(token);
    expect(listed).toEqual(
      expect.arrayContaining([
        "list_topic_kits",
        "create_topic_kit",
        "topic_kit",
        "save_kit_block",
        "approve_kit_version",
        "block_kit_version",
        "start_kit_job",
        "start_kit_plan",
        "all_kit_jobs",
        "cancel_kit_job",
        "retry_kit_job",
        "kit_sources",
        "kit_source_register",
        "approve_kit_source",
        "translate_kit",
        "course_from_kit",
      ]),
    );
    const reviewer = await member(["reviewer"]);
    const reviewing = await tools(await reviewer.token("write"));
    expect(reviewing).toEqual(
      expect.arrayContaining(["topic_kit", "kit_version", "approve_kit_version", "approve_kit_project"]),
    );
    expect(reviewing).not.toContain("save_kit_block");
    expect(reviewing).not.toContain("create_topic_kit");
    expect(await tools(await (await member(["support"])).token("write"))).not.toContain("list_topic_kits");

    const call = await app.inject({
      method: "POST",
      url: "/api/mcp",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        jsonrpc: "2.0",
        id: ++id,
        method: "tools/call",
        params: {
          name: "create_topic_kit",
          arguments: { key: `mcp-${Date.now() % 100000}`, title: "From a tool", language: "en" },
        },
      },
    });
    const result = call.json().result;
    expect(result.isError, JSON.stringify(result)).toBeUndefined();
    expect(result.structuredContent.topic).toMatchObject({ title: "From a tool", workPath: "public" });
    const approveSource = () =>
      app.inject({
        method: "POST",
        url: "/api/mcp",
        headers: { authorization: `Bearer ${token}` },
        payload: {
          jsonrpc: "2.0",
          id: ++id,
          method: "tools/call",
          params: {
            name: "approve_kit_source",
            arguments: { url: "https://kits.example.org/guide", basis: "Our own help pages", confirm: true },
          },
        },
      });
    const request = (await approveSource()).json().result;
    expect(request.isError).toBe(true);
    expect(request.structuredContent.approval).toMatchObject({ tool: "approve_kit_source" });
    expect((await content.post("/api/mcp/approve", request.structuredContent.approval)).statusCode).toBe(200);
    const given = await approveSource();
    expect(given.json().result.isError, given.body).toBeUndefined();
    const [src] = await sql<
      { approval: string; status: string; approvedBy: string | null }[]
    >`select approval, status, approved_by from kit_sources where url = 'https://kits.example.org/guide' and tenant_id is null`;
    expect(src).toEqual({ approval: "person", status: "ok", approvedBy: null });
  }, 60_000);
});

describe("the factory's money figures come from the database", () => {
  it("takes a job's safety net from platform_settings 'courseCostCaps', with the old figures until it says otherwise", async () => {
    const [before] = await sql<{ value: unknown }[]>`select value from platform_settings where key = 'courseCostCaps'`;
    try {
      await sql`delete from platform_settings where key = 'courseCostCaps'`;
      expect(await jobSafety(sql)).toEqual(JOB_SAFETY_EUR);
      // The portal's caps in the same row stay its own; the console's two sit beside them.
      await sql`insert into platform_settings (key, value) values ('courseCostCaps', ${sql.json({ proSoftEur: 3, proHardEur: 6, blockEur: 2, jobWriteEur: 7.5, jobCheckEur: 4 })})`;
      expect(await jobSafety(sql)).toEqual({ write: 7.5, check: 4 });
      // A figure that isn't one counts as missing.
      await sql`update platform_settings set value = ${sql.json({ jobWriteEur: "9", jobCheckEur: -1 })} where key = 'courseCostCaps'`;
      expect(await jobSafety(sql)).toEqual(JOB_SAFETY_EUR);
    } finally {
      await sql`delete from platform_settings where key = 'courseCostCaps'`;
      if (before)
        await sql`insert into platform_settings (key, value) values ('courseCostCaps', ${sql.json(before.value as never)})`;
    }
  });
});
