// Platform jobs, part 1: the job client (asking and waiting through LISTEN), support's steps on people and free
// learners (sign-out, two-step reset, access link, unlock, erasure) with the organisation's instruction, following
// jobs, ticket mails, and the platform's own files for the course factory. Part 2 (standard materials, the lab, the
// LTI key, the switch's extensions, MCP tools, creating an organisation) is in platform-jobs-tools.test.ts; the
// set-up (app, database, the portal's worker, helpers) is in platform-jobs-setup.ts.
import { describe, expect, it } from "vitest";
import { askAndWait, outcome } from "../src/platform-jobs.js";
import { smtpStub } from "./smtp-stub.js";
import {
  MEMBER,
  NO_ADMIN,
  WHY,
  WHY_LOGGED,
  auditOf,
  jobsOf,
  learner,
  member,
  organisation,
  portal,
  sql,
  usePlatformJobsApp,
} from "./platform-jobs-setup.js";

usePlatformJobsApp();
// The cases' own counter for unique names (the helpers count in platform-jobs-setup.ts; every name that must be
// unique also carries Date.now()).
let n = 0;

describe("the job client", () => {
  it("asks with the operator's email, waits through LISTEN, and gives a job still on its way back as queued or running", async () => {
    const staff = { id: "x", email: "op@example.test", name: "Op", roles: ["admin" as const] };
    portal.on("unlock", () => ({ result: { unlocked: true } }));
    const done = await askAndWait(sql, "unlock", { accountId: await learner() }, staff);
    expect(done).toMatchObject({
      status: "done",
      result: { unlocked: true },
      requestedBy: "op@example.test",
      error: null,
      code: null,
    });

    // Nobody does this kind: the wait ends with where it stands.
    const pending = await askAndWait(sql, "sign_out", { accountId: await learner() }, staff, { timeoutMs: 300 });
    expect(pending).toEqual({ id: expect.any(String), status: "queued" });
    expect((await outcome(sql, pending.id))!.status).toBe("queued");
    await portal.finish(pending.id, { error: "not_found", detail: "no such account" });
    expect(await outcome(sql, pending.id)).toMatchObject({
      status: "failed",
      error: "not_found",
      code: "not_found",
      detail: "no such account",
    });
  });
});

describe("people and free learners", () => {
  it("asks the portal to sign out, reset, email a link and unlock, for support only, in the contract's shape", async () => {
    const support = await member(["support"]);
    const auditor = await member(["auditor"]);
    const content = await member(["content"]);
    const org = await organisation();
    const free = await learner();
    portal
      .on("sign_out", () => ({ result: { signedOut: true } }))
      .on("reset_two_factor", () => ({ result: { reset: true } }))
      .on("access_link", (j) => ({ result: { purpose: "userId" in j.payload ? "reset" : "magic", emailed: true } }))
      .on("unlock", () => ({ result: { unlocked: true } }));

    for (const action of ["sign-out", "reset-two-factor", "access-link", "unlock"]) {
      expect((await auditor.post(`/api/people/${org.user}/${action}`)).statusCode).toBe(403);
      expect((await content.post(`/api/learners/${free}/${action}`)).statusCode).toBe(403);
    }
    expect(await jobsOf(auditor.email)).toEqual([]);

    const out = await support.post(`/api/people/${org.user}/access-link`, MEMBER);
    expect(out.statusCode, out.body).toBe(200);
    expect(out.json().job).toMatchObject({
      kind: "access_link",
      status: "done",
      result: { purpose: "reset", emailed: true },
    });
    // The link itself never comes to the console.
    expect(out.body).not.toMatch(/https?:\/\//);
    expect((await support.post(`/api/people/${org.user}/sign-out`, MEMBER)).json().job.result).toEqual({
      signedOut: true,
    });
    expect((await support.post(`/api/people/${org.user}/reset-two-factor`, MEMBER)).json().job.result).toEqual({
      reset: true,
    });
    expect((await support.post(`/api/people/${org.user}/unlock`, MEMBER)).json().job.result).toEqual({
      unlocked: true,
    });
    // A platform account: only from the ticket it reported (ADR 0022), a few words don't do.
    expect((await support.post(`/api/learners/${free}/access-link`, WHY)).json().error).toBe("ticket_required");
    const [own] = await sql<{ number: string }[]>`
      insert into support_tickets (tenant_id, reporter_account_id, queue, subject, category)
      values (null, ${free}, 'platform', 'Locked out', 'access') returning number::text`;
    const FROM_TICKET = { ticket: Number(own!.number) };
    expect((await support.post(`/api/learners/${free}/access-link`, FROM_TICKET)).json().job.result).toEqual({
      purpose: "magic",
      emailed: true,
    });
    expect((await support.post(`/api/learners/${free}/sign-out`, FROM_TICKET)).statusCode).toBe(200);
    // An organisation's account is no free learner; an unknown person is refused before any job.
    expect((await support.post(`/api/learners/${org.account}/unlock`, FROM_TICKET)).statusCode).toBe(404);
    expect((await support.post(`/api/people/00000000-0000-4000-8000-000000000000/unlock`, MEMBER)).statusCode).toBe(
      404,
    );

    const jobs = await jobsOf(support.email);
    expect(jobs.map((j) => [j.kind, j.payload, j.requestedBy])).toEqual([
      [
        "access_link",
        { userId: org.user, instruction: { exception: "no_reachable_admin", verification: NO_ADMIN.verification } },
        support.email,
      ],
      [
        "sign_out",
        { userId: org.user, instruction: { exception: "no_reachable_admin", verification: NO_ADMIN.verification } },
        support.email,
      ],
      [
        "reset_two_factor",
        { userId: org.user, instruction: { exception: "no_reachable_admin", verification: NO_ADMIN.verification } },
        support.email,
      ],
      [
        "unlock",
        { userId: org.user, instruction: { exception: "no_reachable_admin", verification: NO_ADMIN.verification } },
        support.email,
      ],
      ["access_link", { accountId: free, ticket: FROM_TICKET.ticket }, support.email],
      ["sign_out", { accountId: free, ticket: FROM_TICKET.ticket }, support.email],
    ]);
    expect((await auditOf(support.id, "person_access_link_emailed")).map((a) => a.detail)).toEqual([
      {
        id: org.user,
        tenantId: org.id,
        email: expect.any(String),
        access: WHY_LOGGED,
        instruction: { exception: "no_reachable_admin", verification: NO_ADMIN.verification },
        job: jobs[0]!.id,
      },
      {
        accountId: free,
        email: expect.any(String),
        access: { purpose: "support_request", note: "", ticket: FROM_TICKET.ticket },
        job: jobs[4]!.id,
      },
    ]);
  }, 60_000);

  it("asks for no job to sign out or reset a member without the organisation's instruction (the portal's ADR 0433)", async () => {
    const support = await member(["support"]);
    const org = await organisation();
    portal
      .on("sign_out", () => ({ result: { signedOut: true } }))
      .on("reset_two_factor", () => ({ result: { reset: true } }));
    for (const action of ["sign-out", "reset-two-factor"]) {
      // (a) a purpose but no ticket and no note, (b) a note too short to say how support checked it.
      for (const body of [
        WHY,
        { ...WHY, noReachableAdmin: true, verification: "Phoned them." },
        { ...WHY, verification: NO_ADMIN.verification },
      ]) {
        const res = await support.post(`/api/people/${org.user}/${action}`, body);
        expect(res.statusCode, `${action} ${JSON.stringify(body)}`).toBe(400);
        expect(res.json().error, action).toBe("instruction_required");
      }
    }
    expect(await jobsOf(support.email)).toEqual([]);
    // (c) a note of 30 characters or more: the job carries the exception.
    const exactly = "Called the director, confirmed";
    expect(exactly.length).toBe(30);
    expect(
      (
        await support.post(`/api/people/${org.user}/sign-out`, {
          ...WHY,
          noReachableAdmin: true,
          verification: exactly,
        })
      ).statusCode,
    ).toBe(200);
    expect((await jobsOf(support.email)).map((j) => [j.kind, j.payload])).toEqual([
      ["sign_out", { userId: org.user, instruction: { exception: "no_reachable_admin", verification: exactly } }],
    ]);
  }, 60_000);

  it("erases a membership, and says clearly when it is the last administrator or erased already", async () => {
    const support = await member(["support"]);
    const org = await organisation();
    const other = await organisation();
    portal.on("erase_person", (j) =>
      j.payload.userId === other.user
        ? { error: "last_admin", detail: "the organisation's last global administrator" }
        : {
            result: {
              erasure: { userId: j.payload.userId, erasedAt: new Date().toISOString(), deleted: {} },
              accountGone: true,
            },
          },
    );

    const gone = await support.delete(`/api/people/${org.user}`, MEMBER);
    expect(gone.statusCode, gone.body).toBe(200);
    expect(gone.json().job.result).toMatchObject({ accountGone: true, erasure: { userId: org.user } });
    const last = await support.delete(`/api/people/${other.user}`, MEMBER);
    expect(last.statusCode).toBe(409);
    expect(last.json()).toMatchObject({
      error: "last_organisation_admin",
      message: "the organisation's last global administrator",
      job: { status: "failed", error: "last_admin" },
    });
    // Erased already (the portal sets erased_at): refused here before a job.
    await sql`update users set erased_at = now() where id = ${org.user}`;
    expect((await support.delete(`/api/people/${org.user}`, MEMBER)).json().error).toBe("already_erased");
    expect((await jobsOf(support.email)).map((j) => [j.kind, j.payload])).toEqual([
      [
        "erase_person",
        { userId: org.user, instruction: { exception: "no_reachable_admin", verification: NO_ADMIN.verification } },
      ],
      [
        "erase_person",
        { userId: other.user, instruction: { exception: "no_reachable_admin", verification: NO_ADMIN.verification } },
      ],
    ]);
    // The portal's own already_erased comes through too.
    portal.on("erase_person", () => ({ error: "already_erased", detail: "this account has already been erased" }));
    const third = await organisation();
    expect((await support.delete(`/api/people/${third.user}`, MEMBER)).json()).toMatchObject({
      error: "already_erased",
    });
  }, 60_000);
});

describe("following jobs", () => {
  it("gives a job still running back as 202; GET /api/jobs/:id follows it for the one who asked, admins and auditors", async () => {
    const support = await member(["support"]);
    const otherSupport = await member(["support"]);
    const auditor = await member(["auditor"]);
    const content = await member(["content"]);
    const org = await organisation();
    portal.on("sign_out", () => "leave");

    const res = await support.post(`/api/people/${org.user}/sign-out`, MEMBER);
    expect(res.statusCode).toBe(202);
    const { id, status } = res.json().job;
    expect(status).toBe("running");
    expect((await support.get(`/api/jobs/${id}`)).json().job).toMatchObject({
      id,
      status: "running",
      kind: "sign_out",
      requestedBy: support.email,
    });
    expect((await otherSupport.get(`/api/jobs/${id}`)).statusCode).toBe(404);
    expect((await content.get(`/api/jobs/${id}`)).statusCode).toBe(404);
    await portal.finish(id, { error: "mail_failed", detail: "the mail server refused the message" });
    expect((await auditor.get(`/api/jobs/${id}`)).json().job).toMatchObject({
      status: "failed",
      error: "mail_failed",
      code: "mail_failed",
    });
    // The newest jobs, for the watching team (the log page), without payloads or bytes.
    const listed = (await auditor.get("/api/jobs")).json().jobs as { id: string; payload?: unknown }[];
    expect(listed.find((j) => j.id === id)).toBeTruthy();
    expect(listed.every((j) => j.payload === undefined)).toBe(true);
    expect((await content.get("/api/jobs")).statusCode).toBe(403);
    // Other watchers list only the jobs they asked for.
    expect(((await support.get("/api/jobs")).json().jobs as { id: string }[]).some((j) => j.id === id)).toBe(true);
    const others = (await otherSupport.get("/api/jobs")).json().jobs as { id: string; requestedBy: string }[];
    expect(others.some((j) => j.id === id)).toBe(false);
    expect(others.every((j) => j.requestedBy === otherSupport.email)).toBe(true);
  }, 60_000);

  it("lets accounting and reviewers follow the jobs they asked for, not others'", async () => {
    const accounting = await member(["accounting"]);
    const reviewer = await member(["reviewer"]);
    const job = async (by: string) =>
      (
        await sql<{ id: string }[]>`insert into platform_jobs (kind, payload, requested_by, status, finished_at)
      values ('remind_sellers', '{}', ${by}, 'done', now()) returning id`
      )[0]!.id;
    const mine = await job(accounting.email);
    const theirs = await job(reviewer.email);
    expect((await accounting.get(`/api/jobs/${mine}`)).json().job).toMatchObject({ id: mine, status: "done" });
    expect((await reviewer.get(`/api/jobs/${theirs}`)).json().job).toMatchObject({ id: theirs, status: "done" });
    expect((await accounting.get(`/api/jobs/${theirs}`)).statusCode).toBe(404);
    expect((await reviewer.get(`/api/jobs/${mine}`)).statusCode).toBe(404);
  }, 60_000);
});

describe("tickets", () => {
  async function ticket(reporter: string) {
    const [t] = await sql<
      { id: string }[]
    >`insert into support_tickets (tenant_id, reporter_account_id, queue, subject, category)
      values (null, ${reporter}, 'platform', ${`Help ${++n}`}, 'question') returning id`;
    return t!.id;
  }

  it("tells the reporter itself after an answer and a new status, never for a note, and keeps the answer when the mail fails", async () => {
    // The console sends the reporter's mail itself (ADR 0004): no job for the portal any more.
    const support = await member(["support"]);
    const id = await ticket(await learner());
    const stub = await smtpStub();
    const refusing = await smtpStub({ refuse: true });
    const way = (port: number) => sql`
      insert into mail_settings (route, smtp_host, smtp_port, smtp_tls, from_address, from_name)
      values ('smtp', '127.0.0.1', ${port}, 'none', 'no-reply@academy.test', 'Academy')`;
    try {
      await sql`delete from mail_settings`;
      await way(stub.port);
      const note = (await support.post(`/api/tickets/${id}/messages`, { body: "A note.", internal: true })).json();
      expect(note.mail).toBeNull();
      const answered = await support.post(`/api/tickets/${id}/messages`, { body: "Try again." });
      expect(answered.statusCode).toBe(201);
      expect(answered.json().mail.detail).toBeNull();
      expect(answered.json().mail).toMatchObject({ status: "done", told: true, code: null });
      expect(stub.messages).toHaveLength(1);
      // The status mail fails: the change stands, the page says so.
      await sql`delete from mail_settings`;
      await way(refusing.port);
      const changed = await support.patch(`/api/tickets/${id}`, { status: "resolved" });
      expect(changed.statusCode).toBe(200);
      expect(changed.json().ticket.status).toBe("resolved");
      expect(changed.json().mail).toMatchObject({ status: "failed", told: false, code: "mail_failed" });
      // A change without a new status sends nothing.
      expect((await support.patch(`/api/tickets/${id}`, { priority: "high" })).json().mail).toBeNull();
      expect(await jobsOf(support.email)).toEqual([]);
      const lines = await sql<{ news: string; sentAt: Date | null }[]>`
        select news, sent_at from platform.ticket_mail_outbox where ticket_id = ${id} order by id`;
      expect(lines.map((l) => [l.news, l.sentAt !== null])).toEqual([
        ["reply", true],
        ["status", false],
      ]);
    } finally {
      await stub.close();
      await refusing.close();
      await sql`delete from mail_settings`;
    }
  }, 60_000);
});

describe("the platform's own files for the course factory (portal ADR 0404)", () => {
  it("send the bytes and what they are to the portal, the person's words as headers, never kept here", async () => {
    const content = await member(["content"]);
    const support = await member(["support"]);
    portal.on("kit_source_file", (j) =>
      j.blob?.length
        ? {
            result: {
              sourceId: "00000000-0000-4000-8000-000000000001",
              url: "file:sha256:ab",
              chars: 42,
              instructionsSuspected: false,
              replaced: null,
            },
          }
        : { error: "validation_failed" },
    );
    const file = Buffer.from("# Handbook\n\nTrainers publish courses.");
    const declaration = "We confirm that this material belongs to the platform.";
    expect(
      (
        await support.raw("/api/kits/files?name=handbook.md&origin=own&confirmed=true", file, {
          "x-kit-declaration": encodeURIComponent(declaration),
        })
      ).statusCode,
    ).toBe(403);
    // Keeping the text needs the confirmation; a licence its proof; a name is a name.
    expect((await content.raw("/api/kits/files?name=handbook.md&origin=own", file)).statusCode).toBe(400);
    expect(
      (
        await content.raw("/api/kits/files?name=norm.pdf&origin=licensed_permanent&confirmed=true", file, {
          "x-kit-declaration": encodeURIComponent(declaration),
        })
      ).statusCode,
    ).toBe(400);
    expect((await content.raw("/api/kits/files?name=a%2Fb.md", file)).statusCode).toBe(400);
    expect((await content.raw("/api/kits/files?name=empty.md", Buffer.alloc(0))).statusCode).toBe(400);

    const up = await content.raw("/api/kits/files?name=handbook.md&origin=own&confirmed=true", file, {
      "x-kit-declaration": encodeURIComponent(declaration),
    });
    expect(up.statusCode, up.body).toBe(200);
    expect(up.json().job.result).toMatchObject({ url: "file:sha256:ab", chars: 42 });
    const sent = portal.seen.find((j) => j.kind === "kit_source_file" && j.requestedBy === content.email)!;
    expect(sent.payload).toEqual({ name: "handbook.md", origin: "own", confirmed: true, declaration });
    expect(Buffer.compare(sent.blob!, file)).toBe(0);
    // The portal empties the blob once the job is done: nothing of the file stays.
    const [row] = await sql<
      { blob: Buffer | null }[]
    >`select blob from platform_jobs where kind = 'kit_source_file' and requested_by = ${content.email}`;
    expect(row!.blob).toBeNull();

    // A broken percent sign in a header is the sender's mistake, and a file larger than the
    // proxy lets through is refused here with that limit: neither reaches the portal.
    const asked = portal.seen.length;
    const bad = await content.raw("/api/kits/files?name=handbook.md&origin=own&confirmed=true", file, {
      "x-kit-declaration": "%E0%A4%A",
    });
    expect([bad.statusCode, bad.json().error]).toEqual([400, "validation_failed"]);
    const big = await content.raw(
      "/api/kits/files?name=big.md&origin=own&confirmed=true",
      Buffer.alloc(16 * 1024 * 1024 + 2, 97),
      { "x-kit-declaration": encodeURIComponent(declaration) },
    );
    expect(big.statusCode).toBe(413);
    expect(portal.seen.length).toBe(asked);
    // The portal's refusal of a file comes with its own status, not as a failed job.
    portal.on("kit_source_file", () => ({
      error: "malware_found",
      detail: "the malware scanner found malware in the file; it was deleted unread",
    }));
    const refused = await content.raw("/api/kits/files?name=handbook.md&origin=own&confirmed=true", file, {
      "x-kit-declaration": encodeURIComponent(declaration),
    });
    expect([refused.statusCode, refused.json().error]).toEqual([422, "malware_found"]);
  });
});
