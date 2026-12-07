// Content moderation (the portal's ADR 0332; DSA Art. 16 and 17): the queues without personal data,
// a notice opened with a purpose, a notice that came by email entered as a platform job, the
// platform's decision as a platform job, measures on an account, the statements of reasons; roles,
// and nothing personal in an address.
// The set-up (app, portal worker, helpers) is in moderation-setup.ts; this file holds the cases.
import { describe, expect, it } from "vitest";
import { type Role } from "../src/auth.js";
import {
  headers,
  member,
  notice,
  organisation,
  portal,
  purpose,
  sql,
  urls,
  useModerationApp,
} from "./moderation-setup.js";

useModerationApp();

describe("the queues and a notice", () => {
  it("lists notices by queue without names or texts, and opens one only with a purpose, logged", async () => {
    const org = await organisation();
    const atOrg = await notice({ tenantId: org.id, account: org.account, handler: "organisation" });
    const ours = await notice({ tenantId: null, account: null, handler: "platform", ground: "terms" });
    const decided = await notice({
      tenantId: org.id,
      account: org.account,
      handler: "organisation",
      ground: "terms",
      status: "decided",
    });
    const support = await member(["support"]);

    const platform = await support.get("/api/notices?queue=platform");
    expect(platform.statusCode, platform.body).toBe(200);
    expect(platform.json().notices.map((x: { id: string }) => x.id)).toContain(ours.id);
    expect(platform.json().notices.map((x: { id: string }) => x.id)).not.toContain(atOrg.id);
    expect(platform.body).not.toMatch(/Rita|rita@|cats|insults|reported words|Ada Author/);
    const illegal = (await support.get("/api/notices?queue=illegal")).json();
    const listed = illegal.notices.find((x: { id: string }) => x.id === atOrg.id);
    expect(listed).toMatchObject({
      ref: atOrg.ref,
      kind: "community_post",
      ground: "illegal",
      handler: "organisation",
      organisation: { id: org.id, name: org.name },
    });
    expect(listed.dueAt).toBeTruthy();
    expect((await support.get("/api/notices?queue=decided")).json().notices.map((x: { id: string }) => x.id)).toContain(
      decided.id,
    );
    expect((await support.get("/api/notices?queue=nothing")).statusCode).toBe(400);

    // Opening needs the purpose, in the headers; never in the address.
    expect((await support.get(`/api/notices/${atOrg.id}`)).json().error).toBe("access_purpose_required");
    expect(
      (await support.get(`/api/notices/${atOrg.id}?accessPurpose=legal_duty&accessNote=DSA%20notice`)).json().error,
    ).toBe("personal_data_in_url");
    const open = await support.get(`/api/notices/${atOrg.id}`, headers);
    expect(open.statusCode, open.body).toBe(200);
    expect(open.json().notice).toMatchObject({
      reporter: { name: "Rita Reporter", email: "rita@reporter.test" },
      explanation: "It insults a group of people.",
      item: { kind: "community_post", label: "A post about cats", excerpt: "The reported words" },
      affected: { accountId: org.account, name: "Ada Author", email: org.email },
      allowed: ["removed", "restricted", "account_restricted", "account_suspended", "no_action"],
    });
    const [log] = await sql<
      { detail: Record<string, unknown> }[]
    >`select detail from admin.audit where staff_id = ${support.id} and action = 'notice_viewed'`;
    expect(log!.detail).toMatchObject({
      noticeId: atOrg.id,
      ref: atOrg.ref,
      access: { purpose: "legal_duty", note: "DSA notice" },
    });
  });

  it("lets operations and auditors read but not decide, and keeps other roles out", async () => {
    const ours = await notice({ tenantId: null, account: null, handler: "platform" });
    for (const roles of [["operations"], ["auditor"]] as Role[][]) {
      const m = await member(roles);
      expect((await m.get("/api/notices")).statusCode).toBe(200);
      expect(
        (
          await m.post(`/api/notices/${ours.id}/decide`, {
            ...purpose,
            decision: "no_action",
            facts: "Nothing illegal found.",
          })
        ).statusCode,
      ).toBe(403);
      expect((await m.post("/api/notices", { ...purpose })).statusCode).toBe(403);
    }
    for (const roles of [["accounting"], ["content"], ["reviewer"]] as Role[][]) {
      const m = await member(roles);
      expect((await m.get("/api/notices")).statusCode).toBe(403);
      expect((await m.get(`/api/notices/${ours.id}`, headers)).statusCode).toBe(403);
      expect((await m.get("/api/statements")).statusCode).toBe(403);
    }
  });
});

describe("entering and deciding", () => {
  it("enters a notice received by email as a platform job with the portal's payload", async () => {
    const support = await member(["support"]);
    portal.on("content_notice_enter", () => ({
      result: { noticeId: "00000000-0000-4000-8000-000000000001", ref: 42, handler: "platform", receiptSent: true },
    }));
    const itemId = "6f1c7a52-8f0e-4b5a-9a43-5d6c1e2f3a4b";
    const body = {
      ...purpose,
      reporterName: "Erik Emailer",
      reporterEmail: "Erik@Mail.test",
      reporterLocale: "et",
      kind: "course",
      itemId,
      link: `https://academy.test/courses/${itemId}`,
      ground: "illegal",
      category: "illegal_intellectual_property",
      explanation: "My photo is used in this course without my permission.",
      goodFaith: true,
      receivedAt: "2026-11-11T08:30:00+01:00",
    };
    const res = await support.post("/api/notices", body);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().job.result).toMatchObject({ ref: 42, receiptSent: true });
    const job = portal.seen.find((j) => j.kind === "content_notice_enter")!;
    expect(job.payload).toEqual({
      reporterName: "Erik Emailer",
      reporterEmail: "erik@mail.test",
      reporterLocale: "et",
      kind: "course",
      itemId,
      link: `https://academy.test/courses/${itemId}`,
      label: "",
      ground: "illegal",
      category: "illegal_intellectual_property",
      explanation: "My photo is used in this course without my permission.",
      goodFaith: true,
      receivedAt: "2026-11-11T07:30:00.000Z",
    });
    expect(job.requestedBy).toBe(support.email);
    const [log] = await sql<
      { detail: Record<string, unknown> }[]
    >`select detail from admin.audit where staff_id = ${support.id} and action = 'notice_entered'`;
    expect(log!.detail).toMatchObject({
      kind: "course",
      reporterEmail: "erik@mail.test",
      access: { purpose: "legal_duty" },
    });

    // Checked before a job is asked for.
    const before = portal.seen.length;
    expect((await support.post("/api/notices", { ...body, category: "terms_spam" })).json().error).toBe(
      "category_ground",
    );
    expect((await support.post("/api/notices", { ...body, goodFaith: false })).json().error).toBe("validation_failed");
    expect((await support.post("/api/notices", { ...body, itemId: null, link: null })).json().error).toBe(
      "notice_item_required",
    );
    expect(
      (
        await support.post("/api/notices", { ...body, receivedAt: new Date(Date.now() + 3_600_000).toISOString() })
      ).json().error,
    ).toBe("received_in_future");
    const { accessPurpose: _a, accessNote: _b, ...noPurpose } = body;
    expect((await support.post("/api/notices", noPurpose)).json().error).toBe("access_purpose_required");
    expect(portal.seen.length).toBe(before);
  });

  it("decides as a platform job, only what fits the kind, a measure with its ground and rule", async () => {
    const org = await organisation();
    const post = await notice({ tenantId: org.id, account: org.account, handler: "organisation" });
    const message = await notice({ tenantId: org.id, account: org.account, handler: "platform", kind: "message" });
    const support = await member(["support"]);
    portal.on("content_notice_decide", () => ({
      result: {
        noticeId: post.id,
        statementId: "00000000-0000-4000-8000-000000000002",
        reporterTold: true,
        statementSent: true,
      },
    }));

    expect(
      (
        await support.post(`/api/notices/${message.id}/decide`, {
          ...purpose,
          decision: "removed",
          facts: "The message is hateful.",
          ground: "law",
          rule: "Penal Code § 151",
        })
      ).json().error,
    ).toBe("decision_not_possible");
    expect(
      (
        await support.post(`/api/notices/${post.id}/decide`, {
          ...purpose,
          decision: "removed",
          facts: "The post is hateful.",
        })
      ).json().error,
    ).toBe("ground_required");
    expect(
      (
        await support.post(`/api/notices/${post.id}/decide`, {
          ...purpose,
          decision: "removed",
          facts: "The post is hateful.",
          ground: "law",
          rule: "x",
        })
      ).json().error,
    ).toBe("ground_required");
    expect(
      (
        await support.post(`/api/notices/${post.id}/decide`, {
          ...purpose,
          decision: "removed",
          facts: "The post is hateful.",
          ground: "law",
          rule: "Penal Code § 151",
          until: "2030-01-01T00:00:00Z",
        })
      ).json().error,
    ).toBe("validation_failed");

    // The platform decides an organisation's notice of illegal content too.
    const res = await support.post(`/api/notices/${post.id}/decide`, {
      ...purpose,
      decision: "account_suspended",
      facts: "The post incites hatred against a group.",
      ground: "law",
      rule: "Penal Code § 151",
      until: "2030-01-01T00:00:00+00:00",
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().job.result).toMatchObject({ reporterTold: true, statementSent: true });
    const job = portal.seen.filter((j) => j.kind === "content_notice_decide").at(-1)!;
    expect(job.payload).toEqual({
      noticeId: post.id,
      decision: "account_suspended",
      facts: "The post incites hatred against a group.",
      ground: "law",
      rule: "Penal Code § 151",
      automated: false,
      until: "2030-01-01T00:00:00.000Z",
    });
    const [log] = await sql<
      { detail: Record<string, unknown> }[]
    >`select detail from admin.audit where staff_id = ${support.id} and action = 'notice_decided'`;
    expect(log!.detail).toMatchObject({
      noticeId: post.id,
      ref: post.ref,
      decision: "account_suspended",
      access: { purpose: "legal_duty" },
    });

    // A failed job comes back as the console's error.
    portal.handlers.clear();
    portal.on("content_notice_decide", () => ({ error: "item_gone", detail: "the reported content no longer exists" }));
    expect(
      (
        await support.post(`/api/notices/${post.id}/decide`, {
          ...purpose,
          decision: "removed",
          facts: "The post is hateful.",
          ground: "law",
          rule: "Penal Code § 151",
        })
      ).json().error,
    ).toBe("item_gone");
  });
});

describe("one decision at a time", () => {
  it("quick clicks on decide or on a measure ask the portal once: the check and the job under one lock", async () => {
    const org = await organisation();
    const post = await notice({ tenantId: org.id, account: org.account, handler: "platform" });
    const support = await member(["support"]);
    // The portal answers only once every other click has its answer (at most 20 s), so each arrives while the
    // first job is open, however slow the machine.
    let gate: Promise<void> = Promise.resolve();
    const slow = <T>(result: T) => gate.then(() => ({ result }));
    const atOnce = <T extends { statusCode: number }>(clicks: (() => Promise<T>)[]) => {
      let open = () => {};
      gate = new Promise<void>((r) => {
        open = r;
        setTimeout(r, 20_000).unref();
      });
      let answered = 0;
      return Promise.all(clicks.map((c) => c().then((r) => (++answered === clicks.length - 1 && open(), r))));
    };
    portal.on("content_notice_decide", () =>
      slow({
        noticeId: post.id,
        statementId: "00000000-0000-4000-8000-000000000005",
        reporterTold: true,
        statementSent: true,
      }),
    );
    portal.on("account_moderation", (j) =>
      slow({
        measureId: "00000000-0000-4000-8000-000000000006",
        statementId: "00000000-0000-4000-8000-000000000007",
        statementSent: true,
        kind: j.payload.kind,
      }),
    );

    const decide = () =>
      support.post(`/api/notices/${post.id}/decide`, {
        ...purpose,
        decision: "removed",
        facts: "The post is hateful.",
        ground: "law",
        rule: "Penal Code § 151",
      });
    const decided = await atOnce([decide, decide, decide, decide]);
    expect(decided.map((r) => r.statusCode).sort(), decided.map((r) => r.body).join(" | ")).toEqual([
      200, 409, 409, 409,
    ]);
    expect(decided.filter((r) => r.statusCode === 409).every((r) => r.json().error === "job_open")).toBe(true);
    const [jobs] = await sql<
      { count: number }[]
    >`select count(*)::int as count from platform_jobs where kind = 'content_notice_decide' and payload->>'noticeId' = ${post.id}`;
    expect(jobs!.count).toBe(1);

    const measure = () =>
      support.post(`/api/accounts/${org.account}/moderation`, {
        ...purpose,
        kind: "restricted",
        facts: "Posted spam in five areas.",
        ground: "terms",
        rule: "Terms of use § 5",
      });
    const measured = await atOnce([measure, measure, measure]);
    expect(measured.map((r) => r.statusCode).sort(), measured.map((r) => r.body).join(" | ")).toEqual([200, 409, 409]);
    const [measures] = await sql<
      { count: number }[]
    >`select count(*)::int as count from platform_jobs where kind = 'account_moderation' and payload->>'accountId' = ${org.account}`;
    expect(measures!.count).toBe(1);

    // Once the portal is done, the next decision goes through.
    expect((await decide()).statusCode).toBe(200);
  }, 60_000);
});

describe("measures on an account and statements of reasons", () => {
  it("restricts, suspends and lifts through platform jobs, never a member of the platform's team", async () => {
    const org = await organisation();
    const support = await member(["support"]);
    portal.on("account_moderation", (j) => ({
      result: {
        measureId: "00000000-0000-4000-8000-000000000003",
        statementId: "00000000-0000-4000-8000-000000000004",
        statementSent: true,
        kind: j.payload.kind,
      },
    }));
    portal.on("account_moderation_lift", (j) => ({ result: { accountId: j.payload.accountId, lifted: true } }));

    const res = await support.post(`/api/accounts/${org.account}/moderation`, {
      ...purpose,
      kind: "restricted",
      facts: "Posted spam in five areas.",
      ground: "terms",
      rule: "Terms of use § 5",
      until: null,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(portal.seen.filter((j) => j.kind === "account_moderation").at(-1)!.payload).toEqual({
      accountId: org.account,
      kind: "restricted",
      facts: "Posted spam in five areas.",
      ground: "terms",
      rule: "Terms of use § 5",
      until: null,
    });
    expect(
      (
        await support.post(`/api/accounts/${org.account}/moderation`, {
          ...purpose,
          kind: "suspended",
          facts: "Posted spam in five areas.",
          ground: "terms",
          rule: "§",
        })
      ).json().error,
    ).toBe("validation_failed");
    expect(
      (
        await support.post(`/api/accounts/${org.account}/moderation`, {
          ...purpose,
          kind: "suspended",
          facts: "Posted spam in five areas.",
          ground: "terms",
          rule: "Terms § 5",
          until: "2020-01-01T00:00:00Z",
        })
      ).json().error,
    ).toBe("until_past");
    const lift = await support.delete(`/api/accounts/${org.account}/moderation`, {
      ...purpose,
      note: "Apologised and removed the spam.",
    });
    expect(lift.statusCode, lift.body).toBe(200);
    expect(portal.seen.filter((j) => j.kind === "account_moderation_lift").at(-1)!.payload).toEqual({
      accountId: org.account,
      note: "Apologised and removed the spam.",
    });

    const auditor = await member(["auditor"]);
    expect(
      (
        await auditor.post(`/api/accounts/${org.account}/moderation`, {
          ...purpose,
          kind: "restricted",
          facts: "Posted spam in five areas.",
          ground: "terms",
          rule: "Terms § 5",
        })
      ).statusCode,
    ).toBe(403);
  });

  it("shows a person's measures and statements with a purpose, and lists statements without names or facts", async () => {
    const org = await organisation();
    const [s] = await sql<{ id: string }[]>`
      insert into statements_of_reasons (account_id, tenant_id, decided_by, action, item_kind, item_label, facts, ground, rule, sent_at)
      values (${org.account}, ${org.id}, 'organisation', 'content_hidden', 'community_post', 'Topic of Ada', 'Ada Author insulted another learner.', 'terms', 'House rules § 2', now())
      returning id`;
    await sql`insert into account_moderation (account_id, kind, facts, ground, rule, operator) values (${org.account}, 'restricted', 'Posted spam in five areas.', 'terms', 'Terms § 5', 'someone@example.test')`;
    const support = await member(["support"]);

    const list = await support.get("/api/statements");
    expect(list.statusCode).toBe(200);
    expect(list.json().statements.find((x: { id: string }) => x.id === s!.id)).toMatchObject({
      action: "content_hidden",
      decidedBy: "organisation",
      rule: "House rules § 2",
      organisation: { id: org.id },
    });
    expect(list.body).not.toMatch(/Ada|insulted/);

    expect((await support.get(`/api/accounts/${org.account}/moderation`)).json().error).toBe("access_purpose_required");
    const view = await support.get(`/api/accounts/${org.account}/moderation`, headers);
    expect(view.statusCode, view.body).toBe(200);
    expect(view.json().inForce).toMatchObject({ kind: "restricted", rule: "Terms § 5", inForce: true });
    expect(view.json().statements[0]).toMatchObject({
      facts: "Ada Author insulted another learner.",
      sentAt: expect.any(String),
    });
    const [log] = await sql<
      { detail: Record<string, unknown> }[]
    >`select detail from admin.audit where staff_id = ${support.id} and action = 'account_moderation_viewed'`;
    expect(log!.detail).toMatchObject({ accountId: org.account, access: { purpose: "legal_duty" } });
  });

  it("never had a name, an email or a purpose in an address", () => {
    expect(urls.length).toBeGreaterThan(10);
    // Only the one request that tried it (and was refused) carried a purpose in its address.
    expect(urls.filter((x) => /accessPurpose|accessNote/.test(x))).toHaveLength(1);
    // Case-sensitive: the names are capitalised, and a random id (lowercase hex) may hold "ada".
    for (const u of urls.filter((x) => !x.startsWith("/api/auth")))
      expect(u, u).not.toMatch(/@|Rita|Erik|Ada|reporter/);
  });
});

describe("the organisations' deadline", () => {
  it("is the platform's setting the portal escalates by: read for the lists, changed by the settings people only", async () => {
    const [before] = await sql<
      { value: unknown }[]
    >`select value from platform_settings where key = 'contentNoticeOrganisationDays'`;
    try {
      const org = await organisation();
      const open = await notice({ tenantId: org.id, account: org.account, handler: "organisation" });
      const support = await member(["support"]);
      const operations = await member(["operations"]);
      const dueOf = async () => {
        const list = (await support.get("/api/notices?queue=organisations")).json();
        const n = list.notices.find((x: { id: string }) => x.id === open.id);
        return {
          days: list.organisationDays as number,
          span: (new Date(n.dueAt).getTime() - new Date(n.receivedAt).getTime()) / 86_400_000,
        };
      };
      // Not written yet (a portal that hasn't started on this version): the portal's start value.
      await sql`delete from platform_settings where key = 'contentNoticeOrganisationDays'`;
      expect(await dueOf()).toEqual({ days: 7, span: 7 });
      // As the portal seeds it from its CONTENT_NOTICE_ORGANISATION_DAYS.
      await sql`insert into platform_settings (key, value) values ('contentNoticeOrganisationDays', '10'::jsonb)`;
      expect(await dueOf()).toEqual({ days: 10, span: 10 });
      // A value the portal wouldn't take counts as its start value here too.
      await sql`update platform_settings set value = '"14"'::jsonb where key = 'contentNoticeOrganisationDays'`;
      expect((await dueOf()).days).toBe(7);

      expect((await support.put("/api/notices/deadline", { days: 3 })).statusCode).toBe(403);
      expect((await operations.put("/api/notices/deadline", { days: 0 })).statusCode).toBe(400);
      expect((await operations.put("/api/notices/deadline", { days: 61 })).statusCode).toBe(400);
      expect((await operations.put("/api/notices/deadline", { days: 2.5 })).statusCode).toBe(400);
      const saved = await operations.put("/api/notices/deadline", { days: 3 });
      expect(saved.statusCode, saved.body).toBe(200);
      expect(saved.json()).toEqual({ organisationDays: 3 });
      const [row] = await sql<
        { value: unknown }[]
      >`select value from platform_settings where key = 'contentNoticeOrganisationDays'`;
      expect(row!.value).toBe(3);
      expect(await dueOf()).toEqual({ days: 3, span: 3 });
      const [log] = await sql<
        { detail: Record<string, unknown> }[]
      >`select detail from admin.audit where staff_id = ${operations.id} and action = 'notice_deadline_changed'`;
      expect(log!.detail).toEqual({ from: 7, to: 3 });
    } finally {
      await sql`delete from platform_settings where key = 'contentNoticeOrganisationDays'`;
      if (before)
        await sql`insert into platform_settings (key, value) values ('contentNoticeOrganisationDays', ${sql.json(before.value as never)})`;
    }
  });
});
