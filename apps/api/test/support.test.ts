// Support's console routes: finding people and learners, platform messages, the platform's ticket queue,
// community moderators and failed videos. The set-up (app, database, portal worker, helpers) is in
// support-setup.ts; this file holds the cases.
import { describe, expect, it } from "vitest";
import { openSecret, sealSecret } from "../src/org-audit.js";
import {
  AUDIT,
  consoleKey,
  member,
  organisation,
  platformAccount,
  portal,
  sql,
  useSupportApp,
} from "./support-setup.js";

useSupportApp();
// The cases' own counter for unique names (the helpers count in support-setup.ts; the tags also carry Date.now()).
let n = 0;

describe("people", () => {
  it("finds people for support and auditors, not for content, and only shows them", async () => {
    const support = await member(["support"]);
    const auditor = await member(["auditor"]);
    const content = await member(["content"]);
    const org = await organisation();

    expect((await content.get("/api/people", { "x-academy-search": org.slug, ...AUDIT })).statusCode).toBe(403);
    expect((await support.get("/api/people", { "x-academy-search": org.slug, ...AUDIT })).json().people).toHaveLength(
      2,
    );
    const found = (await auditor.get("/api/people", { "x-academy-search": org.slug, ...AUDIT })).json().people;
    expect(found.map((p: { id: string }) => p.id).sort()).toEqual([org.admin, org.lms].sort());
    expect(found.find((p: { id: string }) => p.id === org.admin)).toMatchObject({
      status: "active",
      hasPassword: true,
      twoFactor: true,
      accountId: org.account,
      organisation: { id: org.id },
    });
    expect(found.find((p: { id: string }) => p.id === org.lms)).toMatchObject({
      status: "invited",
      hasPassword: false,
      accountId: null,
    });
    expect((await auditor.get("/api/people", { "x-academy-search": "a", ...AUDIT })).statusCode).toBe(400);
    // Signing out, the second step, access links and lockouts are platform jobs support asks for (platform-jobs.test.ts).
    for (const action of ["access-link", "sign-out", "reset-two-factor", "unlock"])
      expect((await auditor.post(`/api/people/${org.admin}/${action}`)).statusCode).toBe(403);
    expect((await content.delete(`/api/people/${org.admin}`)).statusCode).toBe(403);
    expect((await sql`select 1 from platform_jobs where payload->>'userId' = ${org.admin}`).length).toBe(0);
    expect((await sql`select 1 from hr_identity_pending where user_id = ${org.admin}`).length).toBe(0);
    expect((await sql`select 1 from auth_tokens where user_id = ${org.admin} or user_id = ${org.lms}`).length).toBe(0);
  }, 60_000);

  it("finds names with %, _ and \\ as typed, not as patterns", async () => {
    const admin = await member(["admin"]);
    const tag = `t${++n}${Date.now()}`;
    const named = async (name: string) =>
      (
        await sql<
          { id: string }[]
        >`insert into accounts (email, name) values (${`${tag}-${n++}@example.test`}, ${name}) returning id`
      )[0]!.id;
    const underscore = await named(`${tag} john_doe`);
    await named(`${tag} johnXdoe`);
    const percent = await named(`${tag} 25% special`);
    await named(`${tag} 25 special`);
    const backslash = await named(`${tag} back\\slash`);
    const find = async (q: string) =>
      (
        (await admin.get("/api/accounts", { "x-academy-search": encodeURIComponent(`${tag} ${q}`) })).json()
          .accounts as { accountId: string }[]
      ).map((a) => a.accountId);
    expect(await find("john_doe")).toEqual([underscore]);
    expect(await find("25%")).toEqual([percent]);
    expect(await find("back\\slash")).toEqual([backslash]);
  }, 60_000);
});

describe("learners", () => {
  it("lists the paying accounts for finance and auditors, free ones as figures; Pro by hand is support's, from the ticket", async () => {
    const accounting = await member(["accounting"]);
    const auditor = await member(["auditor"]);
    const content = await member(["content"]);
    const support = await member(["support"]);
    const admin = await member(["admin"]);
    const learner = await platformAccount();
    const free = await platformAccount();
    expect((await content.get("/api/learners")).statusCode).toBe(403);
    // Support has no list of accounts (ADR 0022).
    expect((await support.get("/api/learners")).statusCode).toBe(403);

    await sql`insert into platform_payments (stripe_id, kind, account_id, description, amount_cents, tax_cents, refunded_cents, currency, status, live, occurred_at)
      values (${`in_learner_${learner.id}`}, 'premium', ${learner.id}, 'Pro', 2490, 0, 490, 'eur', 'refunded', false, now())`;
    const listed = (await auditor.get("/api/learners")).json();
    const ids = listed.learners.map((l: { accountId: string }) => l.accountId);
    expect(ids).toContain(learner.id);
    expect(ids).not.toContain(free.id);
    expect(listed.learners.find((l: { accountId: string }) => l.accountId === learner.id)).toMatchObject({
      paidCents: 2000,
    });
    expect(listed.figures.total).toBeGreaterThanOrEqual(2);
    expect(listed.figures.free).toBeGreaterThanOrEqual(1);
    // No purpose, no log entry for looking at the list.
    expect(
      (await sql`select 1 from admin.audit where staff_id = ${auditor.id} and action = 'learners_listed'`).length,
    ).toBe(0);
    // The term never in the address.
    expect((await accounting.get(`/api/learners?q=${encodeURIComponent(learner.email)}`)).json().error).toBe(
      "personal_data_in_url",
    );
    const searched = (
      await accounting.get("/api/learners", { "x-academy-search": encodeURIComponent(learner.email) })
    ).json();
    expect(searched.learners.map((l: { accountId: string }) => l.accountId)).toEqual([learner.id]);

    // Pro by hand: support's, from the ticket the account reported; no longer accounting's.
    expect((await accounting.put(`/api/learners/${free.id}/plan`, { premium: true })).statusCode).toBe(403);
    expect((await auditor.put(`/api/learners/${free.id}/plan`, { premium: true })).statusCode).toBe(403);
    expect((await support.put(`/api/learners/${free.id}/plan`, { premium: true })).json().error).toBe(
      "ticket_required",
    );
    const [other] = await sql<{ number: string }[]>`
      insert into support_tickets (tenant_id, reporter_account_id, queue, subject, category)
      values (null, ${learner.id}, 'platform', 'Pro please', 'billing') returning number::text`;
    expect(
      (await support.put(`/api/learners/${free.id}/plan`, { premium: true, ticket: Number(other!.number) })).json()
        .error,
    ).toBe("ticket_not_for_account");
    const [own] = await sql<{ number: string }[]>`
      insert into support_tickets (tenant_id, reporter_account_id, queue, subject, category)
      values (null, ${free.id}, 'platform', 'Pro please', 'billing') returning number::text`;
    const ticket = Number(own!.number);
    expect(
      (await support.put(`/api/learners/${free.id}/plan`, { premium: true, until: "2001-01-01", ticket })).json().error,
    ).toBe("premium_past");
    const set = (
      await support.put(`/api/learners/${free.id}/plan`, {
        premium: true,
        until: "2999-12-31",
        note: "goodwill",
        ticket,
      })
    ).json().learner;
    expect(set).toMatchObject({
      accountId: free.id,
      premium: true,
      source: "manual",
      until: "2999-12-31",
      note: "goodwill",
    });
    const [row] = await sql<
      { setBy: string | null }[]
    >`select set_by from platform_plans where account_id = ${free.id}`;
    expect(row!.setBy).toBeNull();
    const [logged] = await sql<{ detail: Record<string, unknown> }[]>`
      select detail from admin.audit where staff_id = ${support.id} and action = 'premium_set'`;
    expect(logged!.detail).toMatchObject({ id: free.id, access: { ticket } });
    // Now Pro, so paying.
    expect(
      (await accounting.get("/api/learners")).json().learners.map((l: { accountId: string }) => l.accountId),
    ).toContain(free.id);
    // An administrator ends it from Accounts, without a purpose; the change is logged.
    expect((await admin.put(`/api/accounts/${free.id}/plan`, { premium: false })).json().learner).toMatchObject({
      premium: false,
      source: null,
    });
    expect((await support.put(`/api/accounts/${free.id}/plan`, { premium: true })).statusCode).toBe(403);
    expect((await sql`select 1 from platform_plans where account_id = ${free.id}`).length).toBe(0);
    expect(
      (
        await sql`select 1 from admin.audit where staff_id = ${admin.id} and action = 'premium_ended' and detail->>'id' = ${free.id}`
      ).length,
    ).toBe(1);
    const org = await organisation();
    expect((await admin.put(`/api/accounts/${org.account}/plan`, { premium: true })).statusCode).toBe(404);
  }, 60_000);
});

describe("platform messages", () => {
  it("writes conversations the person reads in the portal, sealed, without an author account", async () => {
    const support = await member(["support"]);
    const auditor = await member(["auditor"]);
    const content = await member(["content"]);
    const learner = await platformAccount();
    expect((await content.get("/api/messages")).statusCode).toBe(403);
    expect(
      (await auditor.post("/api/messages", { recipientAccountId: learner.id, subject: "Hi", body: "Hello" }))
        .statusCode,
    ).toBe(403);

    const started = await support.post("/api/messages", {
      recipientAccountId: learner.id,
      subject: "Your course",
      body: "It starts on Monday.",
    });
    expect(started.statusCode).toBe(201);
    const id = started.json().id;
    const [m] = await sql<
      { authorAccountId: string | null; fromTeam: boolean; body: Buffer }[]
    >`select author_account_id, from_team, body from platform_messages where conversation_id = ${id}`;
    expect(m).toMatchObject({ authorAccountId: null, fromTeam: true });
    expect(openSecret(consoleKey, m!.body)).toBe("It starts on Monday.");

    // The portal's learner side: its conversation list and its unread count.
    const mine = await sql<{ id: string; subject: Buffer; unread: number }[]>`
      select c.id, c.subject, (select count(*)::int from platform_messages m where m.conversation_id = c.id and m.from_team = true
        and m.created_at > coalesce(c.person_read_at, '-infinity')) as unread
      from platform_conversations c join accounts a on a.id = c.account_id left join tenants t on t.id = a.tenant_id
      where c.account_id = ${learner.id} order by c.last_message_at desc`;
    expect(mine).toHaveLength(1);
    expect(openSecret(consoleKey, mine[0]!.subject)).toBe("Your course");
    expect(mine[0]!.unread).toBe(1);
    const [badge] = await sql<
      { n: number }[]
    >`select count(*)::int as n from platform_messages m join platform_conversations c on c.id = m.conversation_id
      where c.account_id = ${learner.id} and m.from_team and m.created_at > coalesce(c.person_read_at, '-infinity')`;
    expect(badge!.n).toBe(1);

    // The person answers in the portal; the team sees it unread until someone who answers opens it.
    await sql`insert into platform_messages (conversation_id, author_account_id, from_team, body) values (${id}, ${learner.id}, false, ${sealSecret(consoleKey, "Thanks!")})`;
    expect(
      (await support.get("/api/messages")).json().conversations.find((c: { id: string }) => c.id === id).unread,
    ).toBe(1);
    const read = (await auditor.get(`/api/messages/${id}`)).json().conversation;
    expect(read).toMatchObject({ canReply: false, subject: "Your course" });
    expect(read.messages.map((x: { body: string; author: string | null }) => [x.body, x.author])).toEqual([
      ["It starts on Monday.", support.name],
      ["Thanks!", learner.name],
    ]);
    expect(
      (await support.get("/api/messages")).json().conversations.find((c: { id: string }) => c.id === id).unread,
    ).toBe(1);
    // Reading changes nothing, also for someone who answers (a read token reads the same route); the
    // page marks it read when they open it.
    expect((await support.get(`/api/messages/${id}`)).json().conversation).toMatchObject({ canReply: true, unread: 1 });
    expect(
      (await support.get("/api/messages")).json().conversations.find((c: { id: string }) => c.id === id).unread,
    ).toBe(1);
    expect((await auditor.post(`/api/messages/${id}/read`)).statusCode).toBe(403);
    expect((await support.post(`/api/messages/${id}/read`)).statusCode).toBe(200);
    expect(
      (await support.get("/api/messages")).json().conversations.find((c: { id: string }) => c.id === id).unread,
    ).toBe(0);
    expect((await support.post(`/api/messages/${id}`, { body: "See you." })).statusCode).toBe(201);
    expect(
      (
        await sql`select 1 from platform_messages where conversation_id = ${id} and from_team and author_account_id is null`
      ).length,
    ).toBe(2);
  }, 60_000);

  it("sends an announcement to everyone in an organisation as one conversation each", async () => {
    const support = await member(["support"]);
    const auditor = await member(["auditor"]);
    const org = await organisation();
    expect(
      (await support.post("/api/announcements", { audience: "organisation", subject: "Hi", body: "x" })).statusCode,
    ).toBe(400);
    expect(
      (
        await auditor.post("/api/announcements", {
          audience: "organisation",
          tenantId: org.id,
          subject: "Hi",
          body: "x",
        })
      ).statusCode,
    ).toBe(403);
    const sent = (
      await support.post("/api/announcements", {
        audience: "organisation",
        tenantId: org.id,
        subject: "Maintenance",
        body: "Sunday night.",
      })
    ).json();
    // Only the member with an account is reached (the LMS member has none).
    expect(sent.recipients).toBe(1);
    const [c] = await sql<{ accountId: string; startedBy: string | null; subject: Buffer; teamReadAt: Date | null }[]>`
      select account_id, started_by, subject, team_read_at from platform_conversations where announcement_id = ${sent.id}`;
    expect(c).toMatchObject({ accountId: org.account, startedBy: null });
    expect(c!.teamReadAt).not.toBeNull();
    expect(openSecret(consoleKey, c!.subject)).toBe("Maintenance");
    const [a] = await sql<
      { sentBy: string | null }[]
    >`select sent_by from platform_announcements where id = ${sent.id}`;
    expect(a!.sentBy).toBeNull();
    const listed = (await auditor.get("/api/announcements"))
      .json()
      .announcements.find((x: { id: string }) => x.id === sent.id);
    expect(listed).toMatchObject({
      subject: "Maintenance",
      audience: "organisation",
      recipients: 1,
      read: 0,
      replied: 0,
      sentBy: support.name,
    });
    // Not in the team's conversations until the person answers.
    expect(
      (await support.get("/api/messages"))
        .json()
        .conversations.some((x: { person: { accountId: string } }) => x.person.accountId === org.account),
    ).toBe(false);
  }, 60_000);
});

describe("tickets", () => {
  async function ticket(queue: "platform" | "organisation", tenantId: string | null, reporter: string) {
    const [t] = await sql<
      { id: string; number: string }[]
    >`insert into support_tickets (tenant_id, reporter_account_id, queue, subject, category)
      values (${tenantId}, ${reporter}, ${queue}, ${`Help ${++n}`}, 'question') returning id, number::text`;
    await sql`insert into support_ticket_messages (ticket_id, author_account_id, side, body) values (${t!.id}, ${reporter}, 'reporter', 'It doesn''t work.')`;
    return { id: t!.id, number: Number(t!.number) };
  }

  it("handles the platform's queue: answers, notes, status and priority; the organisations' queue stays out of reach", async () => {
    const support = await member(["support"]);
    const auditor = await member(["auditor"]);
    const content = await member(["content"]);
    const org = await organisation();
    const learner = await platformAccount();
    const mine = await ticket("platform", null, learner.id);
    const theirs = await ticket("organisation", org.id, org.account);

    expect((await content.get("/api/tickets")).statusCode).toBe(403);
    const listed = (await auditor.get("/api/tickets")).json().tickets.map((t: { id: string }) => t.id);
    expect(listed).toContain(mine.id);
    expect(listed).not.toContain(theirs.id);
    // One person's tickets, as a free learner's page lists them.
    const other = await ticket("platform", null, (await platformAccount()).id);
    const own = (await auditor.get(`/api/tickets?status=all&account=${learner.id}`))
      .json()
      .tickets.map((t: { id: string }) => t.id);
    expect(own).toEqual([mine.id]);
    expect(own).not.toContain(other.id);
    expect((await support.get(`/api/tickets/${theirs.id}`)).statusCode).toBe(404);
    expect((await support.post(`/api/tickets/${theirs.id}/messages`, { body: "x" })).statusCode).toBe(404);
    expect((await support.patch(`/api/tickets/${theirs.id}`, { status: "closed" })).statusCode).toBe(404);
    expect((await auditor.post(`/api/tickets/${mine.id}/messages`, { body: "x" })).statusCode).toBe(403);
    expect((await auditor.get(`/api/tickets/${mine.id}`)).json().ticket).toMatchObject({
      canWrite: false,
      status: "new",
      reporter: { email: learner.email },
    });

    // A note leaves it new; the first answer puts it in work and stops the response deadline.
    await support.post(`/api/tickets/${mine.id}/messages`, { body: "Looks like the cache.", internal: true });
    expect((await support.get(`/api/tickets/${mine.id}`)).json().ticket.status).toBe("new");
    const answered = (await support.post(`/api/tickets/${mine.id}/messages`, { body: "Try again now, please." })).json()
      .ticket;
    expect(answered).toMatchObject({ status: "open", sla: { respondBy: null } });
    const replies = await sql<
      { side: string; internal: boolean; authorAccountId: string | null; authorUserId: string | null }[]
    >`
      select side, internal, author_account_id, author_user_id from support_ticket_messages where ticket_id = ${mine.id} order by created_at, id`;
    expect(replies.slice(1)).toEqual([
      { side: "platform", internal: true, authorAccountId: null, authorUserId: null },
      { side: "platform", internal: false, authorAccountId: null, authorUserId: null },
    ]);
    const [t] = await sql<
      { firstResponseAt: Date | null }[]
    >`select first_response_at from support_tickets where id = ${mine.id}`;
    expect(t!.firstResponseAt).not.toBeNull();
    // The reporter's side of the portal hides notes: what it would show.
    const shown = await sql`select 1 from support_ticket_messages where ticket_id = ${mine.id} and not internal`;
    expect(shown.length).toBe(2);

    expect((await support.patch(`/api/tickets/${mine.id}`, { assigneeId: learner.id })).json().error).toBe(
      "not_assignable",
    );
    const changed = (await support.patch(`/api/tickets/${mine.id}`, { status: "resolved", priority: "high" })).json()
      .ticket;
    expect(changed).toMatchObject({ status: "resolved", priority: "high" });
    expect(changed.messages.at(-1).operator).toBe(support.name);
    expect(
      changed.events.map((e: { kind: string; value: string; operator: string | null }) => [
        e.kind,
        e.value,
        e.operator,
      ]),
    ).toEqual([
      ["status", "open", support.name],
      ["status", "resolved", support.name],
      ["priority", "high", support.name],
    ]);
    const [resolved] = await sql<
      { resolvedAt: Date | null }[]
    >`select resolved_at from support_tickets where id = ${mine.id}`;
    expect(resolved!.resolvedAt).not.toBeNull();
  }, 60_000);

  it("merges a ticket into another of the same person and keeps prepared answers", async () => {
    const support = await member(["support"]);
    const auditor = await member(["auditor"]);
    const learner = await platformAccount();
    const other = await platformAccount();
    const a = await ticket("platform", null, learner.id);
    const b = await ticket("platform", null, learner.id);
    const c = await ticket("platform", null, other.id);
    expect((await support.post(`/api/tickets/${a.id}/merge`, { into: c.number })).json().error).toBe("not_mergeable");
    const merged = (await support.post(`/api/tickets/${a.id}/merge`, { into: b.number })).json().ticket;
    expect(merged.id).toBe(b.id);
    expect(merged.messages).toHaveLength(2);
    const [closed] = await sql<
      { status: string; mergedInto: string }[]
    >`select status, merged_into from support_tickets where id = ${a.id}`;
    expect(closed).toEqual({ status: "closed", mergedInto: b.id });

    expect((await auditor.post("/api/ticket-replies", { title: "Hello", body: "Hi there" })).statusCode).toBe(403);
    const saved = (await support.post("/api/ticket-replies", { title: "Hello", body: "Hi there" })).json().reply;
    expect(
      (await auditor.get("/api/ticket-replies")).json().replies.some((r: { id: string }) => r.id === saved.id),
    ).toBe(true);
    const [row] = await sql<
      { tenantId: string | null; createdBy: string | null }[]
    >`select tenant_id, created_by from support_canned_replies where id = ${saved.id}`;
    expect(row).toEqual({ tenantId: null, createdBy: null });
    expect((await support.delete(`/api/ticket-replies/${saved.id}`)).statusCode).toBe(204);
  }, 60_000);
});

describe("community moderators", () => {
  it("adds and removes platform accounts as moderators", async () => {
    const support = await member(["support"]);
    const auditor = await member(["auditor"]);
    const content = await member(["content"]);
    const learner = await platformAccount();
    const org = await organisation();
    expect((await content.get("/api/community/moderators")).statusCode).toBe(403);
    expect((await auditor.post("/api/community/moderators", { email: learner.email })).statusCode).toBe(403);
    expect((await support.post("/api/community/moderators", { email: `ada@${org.slug}.test` })).json().error).toBe(
      "no_platform_account",
    );
    // The role needs a second step (the portal's ADR 0450).
    expect((await support.post("/api/community/moderators", { email: learner.email })).json().error).toBe(
      "second_step_missing",
    );
    await sql`update accounts set totp_secret = ${Buffer.from("secret")}, totp_enabled_at = now() where id = ${learner.id}`;
    const added = (await support.post("/api/community/moderators", { email: learner.email.toUpperCase() })).json()
      .moderators;
    expect(added.map((m: { accountId: string }) => m.accountId)).toContain(learner.id);
    const [row] = await sql<
      { grantedBy: string | null }[]
    >`select granted_by from community_moderators where account_id = ${learner.id}`;
    expect(row!.grantedBy).toBeNull();
    expect(
      (await auditor.get("/api/community/moderators"))
        .json()
        .moderators.some((m: { accountId: string }) => m.accountId === learner.id),
    ).toBe(true);
    const left = (await support.delete(`/api/community/moderators/${learner.id}`)).json().moderators;
    expect(left.some((m: { accountId: string }) => m.accountId === learner.id)).toBe(false);
  }, 60_000);
});

describe("videos", () => {
  it("puts a failed video back in the queue for operations, into the organisation's audit trail", async () => {
    const ops = await member(["operations"]);
    const support = await member(["support"]);
    const org = await organisation();
    const [v] = await sql<
      { id: string }[]
    >`insert into video_assets (tenant_id, status, original_filename, content_type, size_bytes, error, created_by)
      values (${org.id}, 'failed', 'talk.mp4', 'video/mp4', 1000, 'ffmpeg exited', ${org.admin}) returning id`;
    await sql`insert into media_jobs (tenant_id, video_asset_id, status, attempts, last_error) values (${org.id}, ${v!.id}, 'failed', 3, 'ffmpeg exited')`;
    const item = (await ops.get("/api/attention"))
      .json()
      .items.find((i: { videoAssetId?: string }) => i.videoAssetId === v!.id);
    expect(item).toMatchObject({ kind: "media_failed" });

    expect((await support.post(`/api/videos/${v!.id}/retry`)).statusCode).toBe(403);
    // The portal puts it back (its retry_video job); here its stand-in does what the job does.
    portal.on("retry_video", async (j) => {
      const id = String(j.payload.videoId);
      await sql`update video_assets set status = 'queued', error = null, updated_at = now() where id = ${id}`;
      await sql`update media_jobs set status = 'queued', attempts = 0, last_error = null, locked_until = null, run_after = now(), updated_at = now() where video_asset_id = ${id} and status = 'failed'`;
      return { result: { ok: true } };
    });
    const retried = await ops.post(`/api/videos/${v!.id}/retry`);
    expect(retried.statusCode, retried.body).toBe(200);
    expect(portal.seen.at(-1)).toMatchObject({ kind: "retry_video", payload: { videoId: v!.id } });
    const [asset] = await sql<
      { status: string; error: string | null }[]
    >`select status, error from video_assets where id = ${v!.id}`;
    expect(asset).toEqual({ status: "queued", error: null });
    const [job] = await sql<
      { status: string; attempts: number; lastError: string | null }[]
    >`select status, attempts, last_error from media_jobs where video_asset_id = ${v!.id}`;
    expect(job).toEqual({ status: "queued", attempts: 0, lastError: null });
    expect((await ops.post(`/api/videos/${v!.id}/retry`)).statusCode).toBe(404);
    // The organisation's audit entry is the portal's now (its retry_video job), not the console's.
  }, 60_000);
});
