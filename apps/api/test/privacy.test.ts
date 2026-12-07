// The team's access to people (the portal's ADR 0305): a purpose for every search,
// view and action on a person, in the console's log with whom it touched; the person's data protection
// view; the platform's decisions on a platform account's restriction through platform jobs; the
// privacy tickets; consents counted without names.
// The set-up (app, portal worker, helpers) is in privacy-setup.ts; this file holds the cases.
import { describe, expect, it } from "vitest";
import {
  app,
  auditOf,
  heads,
  jobsOf,
  member,
  organisation,
  platformAccount,
  portal,
  query,
  sql,
  ticket,
  urls,
  WHY,
  usePrivacyApp,
} from "./privacy-setup.js";

usePrivacyApp();

describe("the purpose", () => {
  it("is required for a search, the view and every action, and checked before anything is read or done", async () => {
    const support = await member(["support"]);
    const org = await organisation();
    const t = await ticket();

    const search = (o: Record<string, string | number>) => support.get("/api/people", heads({ q: org.slug, ...o }));
    expect((await search({})).json().error).toBe("access_purpose_required");
    expect((await search({ accessPurpose: "made_up", accessNote: "something" })).json().error).toBe(
      "access_purpose_required",
    );
    // A ticket or at least five characters; ten for "other".
    expect((await search({ accessPurpose: "support_request", accessNote: "abc" })).json().error).toBe(
      "access_purpose_required",
    );
    expect((await search({ accessPurpose: "other", accessNote: "because" })).json().error).toBe("access_note_required");
    expect((await search({ accessPurpose: "other", accessNote: "because", ticket: t.number })).json().error).toBe(
      "access_note_required",
    );
    // Only a ticket of the platform's queue.
    expect((await search({ accessPurpose: "support_request", ticket: 999_999_999 })).json().error).toBe(
      "ticket_unknown",
    );
    expect((await search({ accessPurpose: "support_request", ticket: "abc" })).json().error).toBe("ticket_unknown");
    expect(
      (await sql`select 1 from admin.audit where staff_id = ${support.id} and action = 'people_searched'`).length,
    ).toBe(0);

    const ok = await search({ accessPurpose: "support_request", ticket: t.number });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().people.map((p: { id: string }) => p.id)).toEqual([org.user]);
    // Never in the address: a term or a purpose in the query string is refused, even beside the headers.
    expect(
      (
        await support.get(
          `/api/people?${query({ q: org.slug })}`,
          heads({ accessPurpose: "support_request", ticket: t.number }),
        )
      ).json().error,
    ).toBe("personal_data_in_url");
    expect(
      (
        await support.get(
          `/api/people?${query({ accessNote: "lost phone" })}`,
          heads({ q: org.slug, accessPurpose: "support_request", ticket: t.number }),
        )
      ).json().error,
    ).toBe("personal_data_in_url");
    expect((await support.get(`/api/accounts/${org.account}/rights?${query(WHY)}`)).json().error).toBe(
      "personal_data_in_url",
    );
    // Umlauts and spaces travel URI-encoded.
    expect((await search({ accessPurpose: "support_request", accessNote: "Anruf von Jürgen" })).statusCode).toBe(200);

    // The actions and the view refuse without one, before a job.
    for (const action of ["sign-out", "reset-two-factor", "access-link", "unlock"]) {
      expect((await support.post(`/api/people/${org.user}/${action}`)).json().error).toBe("access_purpose_required");
    }
    expect((await support.delete(`/api/people/${org.user}`)).json().error).toBe("access_purpose_required");
    expect((await support.get(`/api/accounts/${org.account}/rights`)).json().error).toBe("access_purpose_required");
    expect(await jobsOf(support.email)).toEqual([]);
  }, 60_000);

  it("goes into the console's log with whom a search found, never the term", async () => {
    urls.length = 0;
    const support = await member(["support"]);
    const org = await organisation();
    const free = await platformAccount();
    const t = await ticket();

    const found = (
      await support.get(
        "/api/people",
        heads({ q: org.slug, accessPurpose: "sign_in_help", ticket: t.number, accessNote: "lost phone" }),
      )
    ).json();
    expect(found.people.map((p: { id: string }) => p.id)).toEqual([org.user]);
    // Platform accounts are not in this search (ADR 0022): Accounts lists them, support opens one from its ticket.
    const byEmail = (await support.get("/api/people", heads({ q: free.email, ...WHY }))).json();
    expect(byEmail).toEqual({ people: [] });

    const logged = await auditOf(support.id, "people_searched");
    expect(logged.map((l) => l.detail)).toEqual([
      {
        access: { purpose: "sign_in_help", note: "lost phone", ticket: t.number },
        found: { people: [org.user] },
      },
      {
        access: { purpose: "data_request", note: "asked by email", ticket: null },
        found: { people: [] },
      },
    ]);
    expect(JSON.stringify(logged)).not.toContain(org.slug);
    expect(JSON.stringify(logged)).not.toContain(free.email);
    // Neither the term nor the note was ever in an address.
    expect(
      urls.filter((u) => u.includes(org.slug) || u.includes(encodeURIComponent(free.email)) || u.includes("lost")),
    ).toEqual([]);
  }, 60_000);

  it("goes along with each action: the ticket into the job (the portal's notice names it), the purpose into the log", async () => {
    const support = await member(["support"]);
    const org = await organisation();
    const free = await platformAccount();
    const t = await ticket();
    portal
      .on("unlock", () => ({ result: { unlocked: true, told: true } }))
      .on("reset_two_factor", () => ({
        error: "notice_failed",
        detail: "the person could not be told by email, so the second step was not reset; try again later",
      }))
      .on("sign_out", () => ({ result: { signedOut: true, told: false } }))
      .on("erase_person", () => ({ result: { erasure: { userId: org.user }, accountGone: true, told: true } }));

    const withTicket = { accessPurpose: "sign_in_help", ticket: t.number };
    expect((await support.post(`/api/people/${org.user}/unlock`, withTicket)).json().job.result).toEqual({
      unlocked: true,
      told: true,
    });
    // A platform account only from the ticket it reported (ADR 0022).
    const own = await ticket("access", free.id);
    const FROM_TICKET = { ticket: own.number };
    expect((await support.post(`/api/learners/${free.id}/sign-out`, WHY)).json().error).toBe("ticket_required");
    expect((await support.post(`/api/learners/${free.id}/sign-out`, { ticket: t.number })).json().error).toBe(
      "ticket_not_for_account",
    );
    // No email, no reset: the portal's refusal comes through with its own code.
    const refused = await support.post(`/api/learners/${free.id}/reset-two-factor`, FROM_TICKET);
    expect(refused.statusCode).toBe(502);
    expect(refused.json()).toMatchObject({ error: "notice_failed", job: { status: "failed", error: "notice_failed" } });
    // Signing out doesn't wait for the email; the result says whether it went out.
    expect((await support.post(`/api/learners/${free.id}/sign-out`, FROM_TICKET)).json().job.result).toEqual({
      signedOut: true,
      told: false,
    });
    expect((await support.delete(`/api/people/${org.user}`, withTicket)).json().job.result).toMatchObject({
      told: true,
    });

    expect((await jobsOf(support.email)).map((j) => [j.kind, j.payload])).toEqual([
      ["unlock", { userId: org.user, ticket: t.number, instruction: { ticket: t.number } }],
      ["reset_two_factor", { accountId: free.id, ticket: own.number }],
      ["sign_out", { accountId: free.id, ticket: own.number }],
      ["erase_person", { userId: org.user, ticket: t.number, instruction: { ticket: t.number } }],
    ]);
    expect((await auditOf(support.id, "person_sign_in_unlocked"))[0]!.detail).toMatchObject({
      id: org.user,
      access: { purpose: "sign_in_help", note: "", ticket: t.number },
    });
    expect((await auditOf(support.id, "person_two_factor_reset"))[0]!.detail).toMatchObject({
      accountId: free.id,
      access: { purpose: "support_request", note: "", ticket: own.number },
    });
    expect((await auditOf(support.id, "person_erased"))[0]!.detail).toMatchObject({
      id: org.user,
      access: { ticket: t.number },
    });
  }, 60_000);

  it("is asked of the MCP tools too", async () => {
    urls.length = 0;
    const support = await member(["support"]);
    const org = await organisation();
    const token = await support.token("read");
    let id = 0;
    const call = async (name: string, args: object) =>
      (
        await app.inject({
          method: "POST",
          url: "/api/mcp",
          headers: { authorization: `Bearer ${token}` },
          payload: { jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } },
        })
      ).json().result;
    const without = await call("platform_find_people", { q: org.slug });
    expect(without.isError).toBe(true);
    const found = await call("platform_find_people", {
      q: org.slug,
      accessPurpose: "support_request",
      accessNote: "asked in a ticket",
    });
    expect(found.isError, JSON.stringify(found)).toBeUndefined();
    expect(found.structuredContent.people.map((p: { id: string }) => p.id)).toEqual([org.user]);
    const rights = await call("person_rights", { id: org.account, ...WHY });
    expect(rights.structuredContent).toMatchObject({
      account: { id: org.account, platform: false },
      restriction: null,
    });
    expect((await auditOf(support.id, "person_rights_viewed")).length).toBe(1);
    // The tools send the term and the purpose as headers too.
    expect(urls.filter((u) => u.includes(org.slug) || u.includes("asked") || u.includes("accessPurpose"))).toEqual([]);
  }, 60_000);
});

describe("the lists of people", () => {
  it("of an organisation states why, by headers, and is logged with whom it listed; finance's paying accounts need no purpose", async () => {
    const support = await member(["operations"]);
    const accounting = await member(["accounting"]);
    const org = await organisation();
    const free = await platformAccount();

    expect((await support.get(`/api/organisations/${org.id}/people`)).json().error).toBe("access_purpose_required");
    const people = await support.get(
      `/api/organisations/${org.id}/people`,
      heads({ accessPurpose: "support_request", accessNote: "new owner needed" }),
    );
    expect(people.statusCode, people.body).toBe(200);
    expect(people.json().people.map((p: { id: string }) => p.id)).toEqual([org.user]);
    expect((await auditOf(support.id, "organisation_people_listed"))[0]!.detail).toEqual({
      tenantId: org.id,
      access: { purpose: "support_request", note: "new owner needed", ticket: null },
      found: { people: [org.user] },
    });

    // The paying accounts (ADR 0022): no purpose, no log entry; the term never in the address.
    expect((await accounting.get(`/api/learners?${query({ q: free.email })}`)).json().error).toBe(
      "personal_data_in_url",
    );
    await sql`insert into platform_plans (account_id, until, note) values (${free.id}, null, 'test')`;
    const listed = await accounting.get("/api/learners", heads({ q: free.email }));
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json().learners.map((l: { accountId: string }) => l.accountId)).toEqual([free.id]);
    expect(await auditOf(accounting.id, "learners_listed")).toEqual([]);
  }, 60_000);
});

describe("a person's data protection view", () => {
  it("shows the restriction, the decisions, the objection, consents and recipients; for support and auditors, not content", async () => {
    const support = await member(["support"]);
    const auditor = await member(["auditor"]);
    const content = await member(["content"]);
    const org = await organisation();
    const free = await platformAccount(org);
    const t = await ticket("privacy", free.id);

    await sql`insert into person_rights (account_id, restricted_at, restriction_ground, restriction_purposes, profiling_objected_at)
      values (${free.id}, now() - interval '2 days', 'accuracy', '{ai,evaluation,reminders}', now() - interval '1 day')`;
    const since = sql`(select restricted_at from person_rights where account_id = ${free.id})`;
    await sql`insert into person_restriction_exceptions (account_id, tenant_id, restriction_since, purpose, basis, reason, decided_by_operator)
      values (${free.id}, null, ${since}, 'ai', 'legal_claims', 'Needed to defend a pending claim.', 'support@console.test')`;
    await sql`insert into person_restriction_exceptions (account_id, tenant_id, restriction_since, purpose, basis, reason)
      values (${free.id}, ${org.id}, ${since}, 'reminders', 'consent', 'The person asked for the reminders.')`;
    // An exception of an earlier restriction doesn't count.
    await sql`insert into person_restriction_exceptions (account_id, tenant_id, restriction_since, purpose, basis, reason)
      values (${free.id}, null, now() - interval '30 days', 'evaluation', 'consent', 'An old decision, long gone.')`;
    await sql`insert into person_restriction_lifts (account_id, tenant_id, restriction_since, reason, announced_at, effective_at)
      values (${free.id}, ${org.id}, ${since}, 'The data was checked and is correct.', now(), now() + interval '7 days')`;
    await sql`insert into person_consents (tenant_id, user_id, kind, text_version, text_hash, given_via) values (${org.id}, ${free.user}, 'keep_recordings', '2026-11-10', ${"a".repeat(64)}, 'account')`;
    await sql`insert into person_consents (tenant_id, user_id, kind, text_version, given_via, withdrawn_at, withdrawn_via) values (${org.id}, ${free.user}, 'photo_public', 'unrecorded', 'migration', now(), 'unproven')`;
    await sql`insert into person_rights_notices (account_id, change, ticket_id) values (${free.id}, 'restricted', ${t.id})`;
    await sql`insert into person_rights_notices (account_id, tenant_id, user_id, change) values (${free.id}, ${org.id}, ${free.user}, 'restricted')`;

    const url = `/api/accounts/${free.id}/rights`;
    const why = heads({ accessPurpose: "data_request", ticket: t.number });
    expect((await content.get(url, why)).statusCode).toBe(403);
    const view = await auditor.get(url, why);
    expect(view.statusCode, view.body).toBe(200);
    const v = view.json();
    expect(v.account).toMatchObject({
      id: free.id,
      platform: true,
      memberships: [{ userId: free.user, organisation: { id: org.id } }],
    });
    expect(v.platformDecides).toBe(true);
    expect(v.noticeDays).toBe(7);
    expect(v.restriction).toMatchObject({ ground: "accuracy", purposes: ["ai", "evaluation", "reminders"] });
    // Where the platform processes: its exception for AI takes AI out.
    expect(v.restriction.platform.inEffect).toEqual(["evaluation", "reminders"]);
    expect(v.restriction.platform.exceptions).toEqual([
      expect.objectContaining({ purpose: "ai", basis: "legal_claims", byOperator: "support@console.test" }),
    ]);
    expect(v.restriction.platform.lift).toBeNull();
    expect(v.restriction.organisations).toEqual([
      expect.objectContaining({
        organisation: expect.stringMatching(/^Org \d+$/),
        exceptions: [expect.objectContaining({ purpose: "reminders", basis: "consent" })],
        lift: expect.objectContaining({ effective: false, reason: "The data was checked and is correct." }),
      }),
    ]);
    expect(v.profilingObjectedAt).not.toBeNull();
    expect(
      v.consents.map((c: { kind: string; withdrawnVia: string | null }) => [c.kind, c.withdrawnVia]).sort(),
    ).toEqual([
      ["keep_recordings", null],
      ["photo_public", "unproven"],
    ]);
    expect(v.notices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ change: "restricted", organisation: null, ticket: t.number }),
        expect.objectContaining({ change: "restricted", organisation: expect.any(String) }),
      ]),
    );
    expect((await auditOf(auditor.id, "person_rights_viewed")).map((a) => a.detail)).toEqual([
      { accountId: free.id, email: free.email, access: { purpose: "data_request", note: "", ticket: t.number } },
    ]);

    // An organisation's account: shown, but the organisation decides.
    const other = (await support.get(`/api/accounts/${org.account}/rights`, heads(WHY))).json();
    expect(other).toMatchObject({
      platformDecides: false,
      restriction: null,
      account: { platform: false, organisation: { id: org.id } },
    });
    expect(
      (await support.get("/api/accounts/00000000-0000-4000-8000-000000000000/rights", heads(WHY))).statusCode,
    ).toBe(404);
  }, 60_000);
});

describe("the platform's decisions on a platform account's restriction", () => {
  it("go to the portal as platform jobs in the contract's shape, for support only, never for an organisation's account", async () => {
    const support = await member(["support"]);
    const auditor = await member(["auditor"]);
    const org = await organisation();
    const free = await platformAccount();
    const exceptionId = "11111111-1111-4111-8111-111111111111";
    portal
      .on("person_restriction_exception", () => ({ result: { exceptionId, restriction: {} } }))
      .on("person_restriction_exception_end", () => ({ result: { restriction: {} } }))
      .on("person_restriction_lift", (j) =>
        j.payload.reason === "The lifting was announced already, twice."
          ? { error: "lift_announced", detail: "the lifting of this restriction is announced already" }
          : {
              result: {
                lift: { id: "l", effectiveAt: new Date(Date.now() + 7 * 86_400_000).toISOString(), effective: false },
              },
            },
      )
      .on("person_restriction_lift_cancel", () => ({ result: { restriction: {} } }));

    const base = `/api/accounts/${free.id}/restriction`;
    const exception = { purpose: "ai", basis: "legal_claims", reason: "Needed to defend a pending claim.", ...WHY };
    expect((await auditor.post(`${base}/exceptions`, exception)).statusCode).toBe(403);
    // The rules of the portal: a purpose, a ground, a reason of 10 to 2000 characters.
    expect((await support.post(`${base}/exceptions`, { ...exception, reason: "too short" })).statusCode).toBe(400);
    expect((await support.post(`${base}/exceptions`, { ...exception, reason: "x".repeat(2001) })).statusCode).toBe(400);
    expect((await support.post(`${base}/exceptions`, { ...exception, basis: "convenience" })).statusCode).toBe(400);
    expect((await support.post(`${base}/exceptions`, { ...exception, accessPurpose: undefined })).json().error).toBe(
      "access_purpose_required",
    );
    // An organisation's account is its administrators' to decide.
    expect((await support.post(`/api/accounts/${org.account}/restriction/exceptions`, exception)).json().error).toBe(
      "organisation_account",
    );
    expect(
      (
        await support.post(`/api/accounts/${org.account}/restriction/lift`, {
          reason: "The ground no longer applies.",
          ...WHY,
        })
      ).statusCode,
    ).toBe(409);
    expect(await jobsOf(support.email)).toEqual([]);

    const granted = await support.post(`${base}/exceptions`, exception);
    expect(granted.statusCode, granted.body).toBe(200);
    expect(granted.json().job.result).toMatchObject({ exceptionId });
    expect((await support.delete(`${base}/exceptions/${exceptionId}`, WHY)).statusCode).toBe(200);
    expect(
      (await support.post(`${base}/lift`, { reason: "The ground no longer applies.", ...WHY })).json().job.result.lift,
    ).toMatchObject({ effective: false });
    const twice = await support.post(`${base}/lift`, { reason: "The lifting was announced already, twice.", ...WHY });
    expect(twice.statusCode).toBe(409);
    expect(twice.json().error).toBe("lift_announced");
    expect((await support.delete(`${base}/lift`, WHY)).statusCode).toBe(200);

    expect((await jobsOf(support.email)).map((j) => [j.kind, j.payload])).toEqual([
      [
        "person_restriction_exception",
        { accountId: free.id, purpose: "ai", basis: "legal_claims", reason: "Needed to defend a pending claim." },
      ],
      ["person_restriction_exception_end", { accountId: free.id, exceptionId }],
      ["person_restriction_lift", { accountId: free.id, reason: "The ground no longer applies." }],
      ["person_restriction_lift", { accountId: free.id, reason: "The lifting was announced already, twice." }],
      ["person_restriction_lift_cancel", { accountId: free.id }],
    ]);
    expect((await auditOf(support.id, "person_restriction_exception_granted"))[0]!.detail).toMatchObject({
      accountId: free.id,
      purpose: "ai",
      basis: "legal_claims",
      access: { purpose: "data_request" },
      job: expect.any(String),
    });
    expect(await auditOf(support.id, "person_restriction_lift_announced")).toHaveLength(2);
    expect(await auditOf(support.id, "person_restriction_lift_cancelled")).toHaveLength(1);
  }, 60_000);

  it("are no MCP tools: they stay in the pages", async () => {
    const support = await member(["support"]);
    const token = await support.token("write");
    const tools = (
      await app.inject({
        method: "POST",
        url: "/api/mcp",
        headers: { authorization: `Bearer ${token}` },
        payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      })
    )
      .json()
      .result.tools.map((x: { name: string }) => x.name);
    expect(tools).toEqual(expect.arrayContaining(["person_rights", "privacy_overview", "platform_find_people"]));
    expect(tools.filter((x: string) => /restriction|lift|exception/.test(x))).toEqual([]);
  }, 60_000);
});

describe("privacy tickets and the overview", () => {
  it("filters the platform's tickets by category and links the privacy notice to its person", async () => {
    const auditor = await member(["auditor"]);
    const free = await platformAccount();
    const notice = await ticket("privacy", free.id);
    const question = await ticket("question", free.id);
    const listed = (await auditor.get(`/api/tickets?status=all&category=privacy&account=${free.id}`)).json().tickets;
    expect(listed.map((x: { id: string }) => x.id)).toEqual([notice.id]);
    expect(listed[0]).toMatchObject({ category: "privacy", reporter: { accountId: free.id } });
    const all = (await auditor.get(`/api/tickets?status=all&account=${free.id}`))
      .json()
      .tickets.map((x: { id: string }) => x.id);
    expect(all.sort()).toEqual([notice.id, question.id].sort());
    expect((await auditor.get("/api/tickets?category=gossip")).statusCode).toBe(400);
  }, 60_000);

  it("counts consents, restrictions and privacy tickets without names", async () => {
    const support = await member(["support"]);
    const content = await member(["content"]);
    const org = await organisation();
    const free = await platformAccount(org);
    expect((await content.get("/api/privacy/overview")).statusCode).toBe(403);
    const before = (await support.get("/api/privacy/overview")).json();
    await sql`insert into person_consents (tenant_id, user_id, kind, text_version, text_hash, given_via) values (${org.id}, ${free.user}, 'course_recommendations', 'v1', ${"b".repeat(64)}, 'account')`;
    await sql`insert into person_consents (tenant_id, user_id, kind, text_version, text_hash, given_via, withdrawn_at, withdrawn_via)
      values (${org.id}, ${free.user}, 'organisation_offers', 'v1', ${"c".repeat(64)}, 'booking', now(), 'unsubscribe_link')`;
    await sql`insert into person_rights (account_id, restricted_at, restriction_ground, restriction_purposes) values (${free.id}, now(), 'objection', '{communications}')`;
    await ticket("privacy", free.id);
    const res = await support.get("/api/privacy/overview");
    expect(res.statusCode, res.body).toBe(200);
    const after = res.json();
    const kind = (o: typeof after, k: string) => o.consents.find((c: { kind: string }) => c.kind === k);
    expect(after.consents.map((c: { kind: string }) => c.kind)).toEqual(
      expect.arrayContaining([
        "keep_recordings",
        "photo_public",
        "trainer_listing",
        "organisation_offers",
        "course_recommendations",
      ]),
    );
    expect(kind(after, "course_recommendations").inForce - kind(before, "course_recommendations").inForce).toBe(1);
    expect(kind(after, "organisation_offers").withdrawn - kind(before, "organisation_offers").withdrawn).toBe(1);
    expect(
      (kind(after, "organisation_offers").withdrawnVia.unsubscribe_link ?? 0) -
        (kind(before, "organisation_offers").withdrawnVia.unsubscribe_link ?? 0),
    ).toBe(1);
    expect(after.restrictions.restricted - before.restrictions.restricted).toBe(1);
    expect(after.restrictions.byPurpose.communications - before.restrictions.byPurpose.communications).toBe(1);
    expect(after.restrictions.platform.accounts - before.restrictions.platform.accounts).toBe(1);
    expect(after.privacyTickets.open - before.privacyTickets.open).toBe(1);
    expect(res.body).not.toContain(free.email);
    expect(res.body).not.toContain(free.id);
  }, 60_000);
});
