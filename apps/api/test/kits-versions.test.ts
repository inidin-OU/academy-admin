// Topic kits in the console, second part: a block's versions. Approving one only with its checks, blocking it with
// its variants and a person's order left to the portal; a reviewer's verdicts on unproven claims; a thinner version
// only with a reason; and the draft course in the platform's academy. Its own file to keep each under the 500-line
// limit; the first part is kits.test.ts, the set-up (app, database, helpers) is in kits-setup.ts.
import { describe, expect, it } from "vitest";
import { FakePortal } from "./portal-worker.js";
import { BODY, config, member, sql, topicWithBlock, useKitsApp } from "./kits-setup.js";

// The helpers count on from 1000 here: the topic keys they make never repeat those of kits.test.ts.
useKitsApp(1000);

describe("topic kits", () => {
  it("approve a version only with its checks, block it with its variants, and leave a person's order to the portal", async () => {
    const content = await member(["content"]);
    const reviewer = await member(["reviewer"]);
    const auditor = await member(["auditor"]);
    const { id } = await topicWithBlock(content);
    const made = await content.post(`/api/kits/${id}/blocks/first-page/versions`, {
      author: { provider: "anthropic", model: "claude" },
      body: BODY,
    });
    expect(made.statusCode, made.body).toBe(201);
    const version = made.json().version;
    expect(version).toMatchObject({
      status: "draft",
      contentVersion: 1,
      language: "en",
      runtimeVersion: "8.4",
      variant: "base",
    });
    expect(version.gaps).toEqual(["review_missing", "copy_unchecked"]);

    expect((await content.post(`/api/kits/versions/${version.id}/approve`)).json()).toMatchObject({
      error: "kit_version_gaps",
      gaps: ["review_missing", "copy_unchecked"],
    });
    expect((await auditor.post(`/api/kits/versions/${version.id}/approve`)).statusCode).toBe(403);
    // The portal's worker records its checks on the text as it is.
    const [v] = await sql<{ bodyHash: string }[]>`select body_hash from kit_block_versions where id = ${version.id}`;
    const check = (by: string) => ({
      at: new Date().toISOString(),
      bodyHash: v!.bodyHash,
      by: { provider: by, model: "m" },
      passed: true,
      notes: "",
      results: [],
    });
    await sql`update kit_block_versions set checks = ${sql.json({ review: check("openai"), originality: check("mistral") })} where id = ${version.id}`;
    const approved = await reviewer.post(`/api/kits/versions/${version.id}/approve`);
    expect(approved.statusCode, approved.body).toBe(200);
    expect(approved.json().version).toMatchObject({ status: "approved", approvedBy: null });
    const [entry] = await sql<
      { topicTitle: string }[]
    >`select topic_title from kit_catalog where version_id = ${version.id}`;
    expect(entry?.topicTitle).toBe("PHP basics");
    expect((await content.put(`/api/kits/versions/${version.id}`, { body: BODY })).json().error).toBe(
      "kit_version_fixed",
    );

    const variant = await content.post(`/api/kits/${id}/blocks/first-page/versions`, {
      variant: "translation",
      basedOn: version.id,
      language: "de",
      body: BODY,
    });
    expect(variant.statusCode, variant.body).toBe(201);
    expect((await auditor.post(`/api/kits/versions/${version.id}/block`, { reason: "dangerous" })).statusCode).toBe(
      403,
    );
    const blocked = await reviewer.post(`/api/kits/versions/${version.id}/block`, { reason: "A dangerous command" });
    expect(blocked.statusCode, blocked.body).toBe(200);
    expect(blocked.json()).toMatchObject({
      version: { status: "blocked", blockedReason: "A dangerous command" },
      compositions: [],
    });
    expect((await reviewer.get(`/api/kits/versions/${variant.json().version.id}`)).json().version.status).toBe(
      "blocked",
    );
    expect((await reviewer.post(`/api/kits/versions/${version.id}/block`, { reason: "again" })).json().error).toBe(
      "kit_version_blocked",
    );

    // A person's order: the portal cancels it (kit_order_cancel, with its refund and notice), only on purpose and once.
    const [order] = await sql<
      { id: string }[]
    >`insert into kit_jobs (topic_id, kind, stage, state, cost_cap_eur) values (${id}, 'order', 'design', '{}'::jsonb, 5) returning id`;
    expect((await content.post(`/api/kits/jobs/${order!.id}/cancel`)).json().error).toBe("order_cancel_unconfirmed");
    const portal = new FakePortal(sql)
      .on("kit_order_cancel", async (j) => {
        await sql`update kit_jobs set status = 'cancelled', finished_at = now() where id = ${String(j.payload.jobId)}`;
        return { result: { jobId: j.payload.jobId, status: "cancelled" } };
      })
      .start();
    try {
      const cancelled = await content.post(`/api/kits/jobs/${order!.id}/cancel`, { confirm: true });
      expect(cancelled.statusCode, cancelled.body).toBe(200);
      expect(cancelled.json()).toMatchObject({
        job: { id: order!.id, status: "cancelled" },
        cancel: { kind: "kit_order_cancel", status: "done", result: { status: "cancelled" } },
      });
      expect((await content.post(`/api/kits/jobs/${order!.id}/cancel`, { confirm: true })).json().error).toBe(
        "kit_job_finished",
      );
      expect(
        (
          await sql`select payload from platform_jobs where kind = 'kit_order_cancel' and payload->>'jobId' = ${order!.id}`
        ).map((x) => x.payload),
      ).toEqual([{ jobId: order!.id }]);
    } finally {
      portal.stop();
    }
  }, 60_000);

  it("let a reviewer judge the claims the factory couldn't prove, a law claim only with its source (portal ADR 0414)", async () => {
    const content = await member(["content"]);
    const reviewer = await member(["reviewer"]);
    const auditor = await member(["auditor"]);
    const { id } = await topicWithBlock(content);
    const claims = [
      { key: "server", sentence: "PHP runs on the server.", kind: "api" },
      { key: "gdpr", sentence: "Logging IP addresses needs a legal basis.", kind: "law" },
      { key: "html", sentence: "PHP sends HTML.", kind: "default" },
    ];
    const version = (
      await content.post(`/api/kits/${id}/blocks/first-page/versions`, {
        author: { provider: "anthropic", model: "claude" },
        body: { ...BODY, claims },
      })
    ).json().version;
    const url = `/api/kits/versions/${version.id}/claims`;
    const judge = (verdicts: object[], who = reviewer) => who.post(url, { verdicts });
    // Without a claims check on this text there is nothing to judge.
    expect((await judge([{ key: "server", verdict: "confirmed", note: "standard behaviour" }])).json().error).toBe(
      "kit_claims_unchecked",
    );

    // The portal's worker: review and copy check passed, one claim proven, two open.
    const [v] = await sql<{ bodyHash: string }[]>`select body_hash from kit_block_versions where id = ${version.id}`;
    type Result = { key: string; passed: boolean; note: string; basis?: string; url?: string };
    const check = (by: string | null, passed: boolean, results: Result[] = []) => ({
      at: new Date().toISOString(),
      bodyHash: v!.bodyHash,
      by: by ? { provider: by, model: "m" } : null,
      passed,
      notes: "",
      results,
    });
    await sql`update kit_block_versions set checks = ${sql.json({
      review: check("openai", true),
      originality: check("mistral", true),
      claims: check(null, false, [
        { key: "server", passed: false, note: "open: no usable source; consensus: openai: unsure" },
        { key: "gdpr", passed: false, note: "open: a statement about the law needs a source; none was found" },
        {
          key: "html",
          passed: true,
          note: "source https://www.php.net/",
          basis: "source",
          url: "https://www.php.net/",
        },
      ]),
    })} where id = ${version.id}`;
    expect((await reviewer.get(`/api/kits/versions/${version.id}`)).json().version.gaps).toEqual(["claims_unproven"]);

    expect(
      (await judge([{ key: "server", verdict: "confirmed", note: "standard behaviour" }], auditor)).statusCode,
    ).toBe(403);
    expect((await judge([{ key: "html", verdict: "confirmed", note: "again" }])).json().error).toBe(
      "validation_failed",
    );
    expect((await judge([{ key: "nope", verdict: "confirmed", note: "who?" }])).json().error).toBe("validation_failed");
    expect((await judge([{ key: "gdpr", verdict: "confirmed", note: "Art. 6 GDPR" }])).json()).toMatchObject({
      error: "validation_failed",
      message: expect.stringMatching(/law needs the source/),
    });

    const first = await judge([{ key: "server", verdict: "confirmed", note: "standard behaviour of PHP" }]);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json().version.gaps).toEqual(["claims_unproven"]);
    const done = await judge([
      {
        key: "gdpr",
        verdict: "confirmed",
        note: "Art. 6(1) GDPR",
        url: "https://eur-lex.europa.eu/eli/reg/2016/679/oj",
      },
    ]);
    expect(done.json().version).toMatchObject({
      gaps: [],
      checks: { claims: { passed: true, current: true, notes: "3 of 3 proven; 1 judged by a person in the console" } },
    });
    const results = Object.fromEntries(
      (done.json().version.checks.claims.results as { key: string; note: string }[]).map((r) => [r.key, r.note]),
    );
    expect(results.server).toBe("confirmed by a person: standard behaviour of PHP");
    expect(results.gdpr).toBe(
      "confirmed by a person against https://eur-lex.europa.eu/eli/reg/2016/679/oj: Art. 6(1) GDPR",
    );

    // Approved: the law claim rests on its source, the person's word on a model's monthly check.
    expect((await reviewer.post(`/api/kits/versions/${version.id}/approve`)).statusCode).toBe(200);
    const basis = await sql<{ claimKey: string; basis: string }[]>`
      select b.claim_key, b.basis from kit_catalog_basis b join kit_catalog c on c.id = b.entry_id where c.version_id = ${version.id} order by b.claim_key`;
    expect(basis).toEqual([
      { claimKey: "gdpr", basis: "source" },
      { claimKey: "html", basis: "source" },
      { claimKey: "server", basis: "model" },
    ]);
    // A wrong one stays failed, with why.
    const other = (
      await content.post(`/api/kits/${id}/blocks/first-page/versions`, {
        author: { provider: "anthropic", model: "claude" },
        body: { ...BODY, claims: [claims[0]] },
      })
    ).json().version;
    const [o] = await sql<{ bodyHash: string }[]>`select body_hash from kit_block_versions where id = ${other.id}`;
    await sql`update kit_block_versions set checks = ${sql.json({ claims: { ...check(null, false, [{ key: "server", passed: false, note: "open" }]), bodyHash: o!.bodyHash } })} where id = ${other.id}`;
    const wrong = await reviewer.post(`/api/kits/versions/${other.id}/claims`, {
      verdicts: [{ key: "server", verdict: "wrong", note: "it also runs on the command line" }],
    });
    expect(wrong.json().version.checks.claims).toMatchObject({
      passed: false,
      results: [{ key: "server", passed: false, note: "wrong, says a person: it also runs on the command line" }],
    });
  }, 60_000);

  it("approve a thinner version than the approved one only with a reason (portal ADR 0406)", async () => {
    const content = await member(["content"]);
    const reviewer = await member(["reviewer"]);
    const { id } = await topicWithBlock(content);
    const rich = { ...BODY, objectives: ["Write a first PHP page", "Print a variable"] };
    const passing = async (versionId: string) => {
      const [v] = await sql<{ bodyHash: string }[]>`select body_hash from kit_block_versions where id = ${versionId}`;
      const check = (by: string) => ({
        at: new Date().toISOString(),
        bodyHash: v!.bodyHash,
        by: { provider: by, model: "m" },
        passed: true,
        notes: "",
        results: [],
      });
      await sql`update kit_block_versions set checks = ${sql.json({ review: check("openai"), originality: check("mistral") })} where id = ${versionId}`;
    };
    const first = (
      await content.post(`/api/kits/${id}/blocks/first-page/versions`, {
        author: { provider: "anthropic", model: "claude" },
        body: rich,
      })
    ).json().version;
    await passing(first.id);
    expect((await reviewer.post(`/api/kits/versions/${first.id}/approve`)).statusCode).toBe(200);
    expect((await reviewer.get(`/api/kits/versions/${first.id}`)).json().version.approvalSources).toEqual([]);

    const second = (
      await content.post(`/api/kits/${id}/blocks/first-page/versions`, {
        author: { provider: "anthropic", model: "claude" },
        body: BODY,
      })
    ).json().version;
    await passing(second.id);
    const view = (await reviewer.get(`/api/kits/versions/${second.id}`)).json().version;
    expect(view.gaps).toEqual(["thinner_than_approved"]);
    expect(view.lostAgainstApproved).toEqual(["objectives: 2 → 1"]);
    expect((await reviewer.post(`/api/kits/versions/${second.id}/approve`)).json()).toMatchObject({
      error: "kit_version_gaps",
      gaps: ["thinner_than_approved"],
    });
    const taken = await reviewer.post(`/api/kits/versions/${second.id}/approve`, {
      acceptThinner: "the second objective belongs to the next block",
    });
    expect(taken.statusCode, taken.body).toBe(200);
    expect(taken.json().version).toMatchObject({
      status: "approved",
      thinnerAccepted: "the second objective belongs to the next block",
    });
  }, 60_000);

  it("make a draft course in the platform's academy once the portal made it", async () => {
    const content = await member(["content"]);
    const { id } = await topicWithBlock(content);
    await content.put(`/api/kits/${id}/modules/start`, {
      title: "Start",
      goal: "A page",
      blocks: ["first-page"],
      finalTask: { title: "Page", task: "Make one" },
    });
    const body = {
      ...BODY,
      questions: [
        {
          key: "q1",
          kind: "choice",
          prompt: "Where does PHP run?",
          options: ["Server", "Browser"],
          correct: [0],
          why: "On the server.",
        },
      ],
    };
    const v = (await content.post(`/api/kits/${id}/blocks/first-page/versions`, { body })).json().version;
    await sql`update kit_block_versions set status = 'approved', approved_at = now() where id = ${v.id}`;
    expect((await content.post(`/api/kits/${id}/course`)).json().error).toBe("kit_academy_missing");

    const [t] = await sql<
      { id: string }[]
    >`insert into tenants (slug, name, cell_id) values (${`akademie-${Date.now()}`}, 'Persönliche Akademie', ${config.portalCellId}) returning id`;
    const [u] = await sql<
      { id: string }[]
    >`insert into users (tenant_id, email, name, roles) values (${t!.id}, 'course-factory@academy.invalid', 'Kursfabrik', '{trainer}') returning id`;
    await sql`insert into personal_academies (cell_id, tenant_id, author_id) values (${config.portalCellId}, ${t!.id}, ${u!.id})`;
    const made = await content.post(`/api/kits/${id}/course`);
    expect(made.statusCode, made.body).toBe(201);
    expect(made.json()).toMatchObject({ lessons: 1, skipped: [] });
    const [course] = await sql<
      { tenantId: string; status: string; aiGenerated: boolean; createdBy: string }[]
    >`select tenant_id, status, ai_generated, created_by from courses where id = ${made.json().courseId}`;
    expect(course).toEqual({ tenantId: t!.id, status: "draft", aiGenerated: true, createdBy: u!.id });
    const items = await sql<
      { type: string }[]
    >`select lo.type from learning_objects lo join course_modules m on m.id = lo.module_id where m.course_id = ${made.json().courseId} order by lo.position`;
    expect(items.map((i) => i.type)).toEqual(["reading", "quiz"]);
    const [event] = await sql<
      { topic: string }[]
    >`select topic from outbox where tenant_id = ${t!.id} and type = 'course.created'`;
    expect(event?.topic).toBe("content.v1");
  }, 60_000);
});
