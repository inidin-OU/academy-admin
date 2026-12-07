// Covers the console's ticket rules (ADR 0004) and “the ticket mails, sent by the console (ADR 0004)”.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { fileLink, fileLinkValid, signFile } from "../src/ticket-file-link.js";
import { renderTicketMail, ticketMailRound } from "../src/ticket-mail.js";
import { connect } from "./db.js";
import { smtpStub } from "./smtp-stub.js";

/*
 * The ticket system in the console (its ADR 0004): the tables in `platform`, the rules in its
 * functions (who sees and does what), the mails it sends from its outbox, and the signed file links.
 * The portal's calls are made here as the portal makes them: with the viewer it signed in.
 */
const mailKey = Buffer.alloc(32, 7);
const consoleKey = Buffer.alloc(32, 9);
const config = { ...loadConfig(), logLevel: "silent" as const, consoleKey, mailKey };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let n = 0;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
});
afterAll(async () => {
  await end();
});
beforeEach(async () => {
  await sql`update platform.ticket_mail_outbox set sent_at = now() where sent_at is null`;
});

type Viewer = {
  accountId?: string | null;
  userId?: string | null;
  tenantId?: string | null;
  orgAdmin?: boolean;
  platformLearner?: boolean;
  name?: string;
};
const call = async <T = Record<string, unknown>>(fn: string, ...args: unknown[]): Promise<T> => {
  const params = args.map((a) =>
    a !== null && typeof a === "object" && !Buffer.isBuffer(a) && !Array.isArray(a) ? sql.json(a as never) : a,
  );
  const placeholders = params.map((_, i) => `$${i + 1}`).join(", ");
  const [r] = await sql.unsafe<{ r: T }[]>(`select platform.${fn}(${placeholders}) as r`, params as never[]);
  return r!.r;
};
const fails = (p: Promise<unknown>, code: string) => expect(p).rejects.toMatchObject({ code });

async function organisation() {
  const slug = `t${++n}-${Date.now()}`;
  const [t] = await sql<
    { id: string }[]
  >`insert into tenants (slug, name) values (${slug}, ${`Org ${n}`}) returning id`;
  const [acc] = await sql<
    { id: string }[]
  >`insert into accounts (email, name, locale, tenant_id) values (${`ada@${slug}.test`}, 'Ada Admin', 'de', ${t!.id}) returning id`;
  const [admin] = await sql<{ id: string }[]>`
    insert into users (tenant_id, email, name, roles, account_id) values (${t!.id}, ${`ada@${slug}.test`}, 'Ada Admin', '{org_admin}', ${acc!.id}) returning id`;
  const [macc] = await sql<
    { id: string }[]
  >`insert into accounts (email, name, locale, tenant_id) values (${`lu@${slug}.test`}, 'Lu Member', 'fr', ${t!.id}) returning id`;
  const [member] = await sql<{ id: string }[]>`
    insert into users (tenant_id, email, name, roles, account_id, locale) values (${t!.id}, ${`lu@${slug}.test`}, 'Lu Member', '{student}', ${macc!.id}, 'fr') returning id`;
  const adminV: Viewer = {
    accountId: acc!.id,
    userId: admin!.id,
    tenantId: t!.id,
    orgAdmin: true,
    platformLearner: false,
    name: "Ada Admin",
  };
  const memberV: Viewer = {
    accountId: macc!.id,
    userId: member!.id,
    tenantId: t!.id,
    orgAdmin: false,
    platformLearner: false,
    name: "Lu Member",
  };
  return { id: t!.id, slug, admin: adminV, member: memberV };
}

const open = (v: Viewer, extra: Record<string, unknown> = {}) =>
  call<{ id: string; number: number; messageId: string }>("ticket_open", v, {
    subject: "Login loops",
    category: "access",
    priority: "normal",
    body: "It keeps asking.",
    context: { page: "/x" },
    ...extra,
  });

describe("the console's ticket rules (ADR 0004)", () => {
  it("puts a member's ticket in the organisation's queue and shows it to its administrators, a stranger nothing", async () => {
    const o = await organisation();
    const other = await organisation();
    const t = await open(o.member);
    const view = await call<{ queue: string; access: Record<string, unknown>; messages: unknown[] }>(
      "ticket_view",
      o.member,
      t.id,
    );
    expect(view).toMatchObject({ queue: "organisation", access: { reporter: true, handler: null, readOnly: false } });
    expect(await call("ticket_view", o.admin, t.id)).toMatchObject({
      access: { reporter: false, handler: "organisation", canEscalate: true },
    });
    await fails(call("ticket_view", other.admin, t.id), "TK404");
    await fails(
      call(
        "ticket_view",
        { accountId: o.admin.accountId, userId: o.admin.userId, tenantId: o.id, orgAdmin: false },
        t.id,
      ),
      "TK404",
    );
    // Lists: mine, the organisation's; the platform's queue isn't listed in the portal.
    expect((await call<unknown[]>("tickets_for", o.member, "mine", "active")).length).toBe(1);
    expect((await call<unknown[]>("tickets_for", o.admin, "organisation", "all")).length).toBe(1);
    await fails(call("tickets_for", o.member, "organisation", "all"), "TK403");
    await fails(call("tickets_for", o.admin, "platform", "all"), "TK403");
  });

  it("hides notes from the reporter, opens a waiting ticket on their answer and starts the clock on the first answer", async () => {
    const o = await organisation();
    const t = await open(o.member);
    await call("ticket_reply", o.admin, t.id, "Looking into it (note).", true);
    await fails(call("ticket_reply", o.member, t.id, "a note?", true), "TK403");
    let mine = await call<{ messages: { internal: boolean }[]; status: string }>("ticket_view", o.member, t.id);
    expect(mine.messages.some((m) => m.internal)).toBe(false);
    expect(mine.status).toBe("new");
    await call("ticket_reply", o.admin, t.id, "Please try again.", false);
    const admin = await call<{ status: string; firstResponseAt: string | null; messages: { internal: boolean }[] }>(
      "ticket_view",
      o.admin,
      t.id,
    );
    expect(admin).toMatchObject({ status: "open" });
    expect(admin.firstResponseAt).not.toBeNull();
    expect(admin.messages.filter((m) => m.internal)).toHaveLength(1);
    await call("ticket_change", o.admin, t.id, { status: "waiting" });
    await call("ticket_reply", o.member, t.id, "Still loops.", false);
    mine = await call("ticket_view", o.member, t.id);
    expect(mine.status).toBe("open");
    // The reporter only closes; then answers are refused.
    await fails(call("ticket_change", o.member, t.id, { priority: "high" }), "TK403");
    await call("ticket_change", o.member, t.id, { status: "closed" });
    await fails(call("ticket_reply", o.member, t.id, "and?", false), "TK409");
  });

  it("hands on to the platform, sends complaints there with a receipt, and refuses categories not picked by hand", async () => {
    const o = await organisation();
    const t = await open(o.member);
    await call("ticket_escalate", o.admin, t.id);
    expect(await call("ticket_view", o.admin, t.id)).toMatchObject({
      queue: "platform",
      escalated: true,
      access: { readOnly: true, handler: null },
    });
    await fails(call("ticket_reply", o.admin, t.id, "more", false), "TK403");
    const c = await open(o.member, { category: "complaint" });
    expect(await call("ticket_view", o.member, c.id)).toMatchObject({ queue: "platform", priority: "high" });
    const [receipt] = await sql<
      { n: number }[]
    >`select count(*)::int as n from platform.ticket_mail_outbox where ticket_id = ${c.id} and news = 'complaint'`;
    expect(receipt!.n).toBe(1);
    await fails(open(o.member, { category: "server" }), "TK400");
    // An administrator's own ticket goes to the platform.
    expect(await call("ticket_view", o.admin, (await open(o.admin)).id)).toMatchObject({ queue: "platform" });
  });

  it("rates, merges tickets of the same person, and keeps canned answers per organisation", async () => {
    const o = await organisation();
    const a = await open(o.member);
    const b = await open(o.member);
    await fails(call("ticket_rate", o.member, a.id, 5, "great"), "TK403");
    await call("ticket_change", o.admin, a.id, { status: "resolved" });
    await call("ticket_rate", o.member, a.id, 5, "great");
    await call("ticket_merge", o.admin, b.id, a.number);
    const merged = await call<{ status: string; mergedInto: { number: number } }>("ticket_view", o.admin, b.id);
    expect(merged).toMatchObject({ status: "closed", mergedInto: { number: a.number } });
    expect((await call<{ messages: unknown[] }>("ticket_view", o.admin, a.id)).messages).toHaveLength(2);
    const r = await call<{ id: string }>("ticket_canned", o.admin, "add", { title: "Hello", body: "Hi there" });
    expect(await call<unknown[]>("ticket_canned", o.admin, "list", {})).toHaveLength(1);
    await fails(call("ticket_canned", o.member, "list", {}), "TK403");
    await call("ticket_canned", o.admin, "delete", { id: r.id });
  });

  it("takes files only with one's own message and shows them only where the message shows", async () => {
    const o = await organisation();
    const t = await open(o.member);
    const fileId = "11111111-1111-4111-8111-111111111111".replace(/1$/, String(n % 10));
    const add = (v: Viewer, messageId: string, id: string) =>
      call("ticket_file_add", v, t.id, {
        id,
        messageId,
        filename: "a.pdf",
        contentType: "application/pdf",
        sizeBytes: 10,
        storageKey: `tickets/${t.id}/${id}`,
      });
    await fails(add(o.admin, t.messageId, fileId), "TK403");
    await add(o.member, t.messageId, fileId);
    expect(await call("ticket_file_get", o.admin, t.id, fileId)).toMatchObject({
      storageKey: `tickets/${t.id}/${fileId}`,
    });
    const note = await call<{ messageId: string }>("ticket_reply", o.admin, t.id, "note with a file", true);
    const noteFile = "22222222-2222-4222-8222-22222222222" + String(n % 10);
    await add(o.admin, note.messageId, noteFile);
    await fails(call("ticket_file_get", o.member, t.id, noteFile), "TK404");
  });

  it("takes an answer by email only from the address it went to, never for the platform's side", async () => {
    const o = await organisation();
    const t = await open(o.member);
    await sql`insert into platform.support_ticket_mail_tokens (token, ticket_id, account_id, user_id, side, email)
      values ('abcdefghijklmnopqrst', ${t.id}, ${o.member.accountId ?? null}, ${o.member.userId ?? null}, 'reporter', ${`lu@${o.slug}.test`})`;
    expect(await call("ticket_reply_by_mail", "abcdefghijklmnopqrst", "someone@else.test", "hi")).toEqual({
      refused: "sender",
    });
    expect(
      await call("ticket_reply_by_mail", "abcdefghijklmnopqrst", `LU@${o.slug}.test`, "Thanks by mail."),
    ).toMatchObject({ side: "reporter" });
    expect(await call("ticket_reply_by_mail", "nope", "x@y.test", "hi")).toEqual({ refused: "unknown" });
  });

  it("erases an account's and an organisation's tickets, and sweeps the platform's after 36 months", async () => {
    const o = await organisation();
    const t = await open(o.member);
    await call("ticket_file_add", o.member, t.id, {
      id: "33333333-3333-4333-8333-333333333333",
      messageId: t.messageId,
      filename: "a",
      contentType: "text/plain",
      sizeBytes: 1,
      storageKey: "k",
    });
    expect(await call<string[]>("tickets_erase_account", o.member.accountId)).toEqual([t.id]);
    await fails(call("ticket_view", o.member, t.id), "TK404");
    const p = await open(o.admin);
    await sql`update platform.support_tickets set status = 'closed', resolved_at = now() - interval '37 months', updated_at = now() - interval '37 months' where id = ${p.id}`;
    const swept = await call<{ deleted: number }>("tickets_sweep", 36, 100);
    expect(swept.deleted).toBeGreaterThanOrEqual(1);
    const q = await open(o.admin);
    await call("tickets_erase_tenant", o.id);
    const [left] = await sql<
      { n: number }[]
    >`select count(*)::int as n from platform.support_tickets where id = ${q.id}`;
    expect(left!.n).toBe(0);
  });

  it("gives the portal the functions and no right on the tables", async () => {
    const rights = await sql<{ t: string; reader: boolean; writer: boolean }[]>`
      select c.relname as t, has_table_privilege('academy_platform_reader', c.oid, 'select') as reader,
        has_table_privilege('academy_platform_writer', c.oid, 'select,insert,update,delete') as writer
      from pg_class c where c.relnamespace = 'platform'::regnamespace and c.relkind = 'r' and (c.relname like 'support_ticket%' or c.relname in ('support_canned_replies', 'ticket_mail_outbox'))`;
    expect(rights.length).toBe(7);
    expect(rights.filter((r) => r.reader || r.writer)).toEqual([]);
    const [fn] = await sql<{ open: boolean; inner: boolean; pub: boolean }[]>`
      select has_function_privilege('academy_platform_writer', 'platform.ticket_open(jsonb, jsonb)', 'execute') as open,
        has_function_privilege('academy_platform_writer', 'platform.ticket_access(jsonb, uuid)', 'execute') as inner,
        has_function_privilege('public', 'platform.ticket_open(jsonb, jsonb)', 'execute') as pub`;
    expect(fn).toEqual({ open: true, inner: false, pub: false });
  });
});

describe("the ticket mails, sent by the console (ADR 0004)", () => {
  it("tells the organisation's administrators of a new ticket in their language, and the reporter of an answer", async () => {
    const stub = await smtpStub();
    try {
      await sql`delete from mail_settings`;
      await sql`insert into mail_settings (route, smtp_host, smtp_port, smtp_tls, from_address, from_name) values ('smtp', '127.0.0.1', ${stub.port}, 'none', 'no-reply@academy.test', 'Academy')`;
      await sql`insert into platform_settings (key, value) values ('portalWebUrl', '"https://portal.academy.test"') on conflict (key) do update set value = excluded.value`;
      const o = await organisation();
      const t = await open(o.member);
      await ticketMailRound(db, config);
      expect(stub.messages).toHaveLength(1);
      expect(stub.messages[0]!.to[0]).toContain(`ada@${o.slug}.test`);
      expect(stub.messages[0]!.data).toContain(`/admin/tickets/${t.id}`);
      await call("ticket_reply", o.admin, t.id, "Try again.", false);
      await ticketMailRound(db, config);
      expect(stub.messages).toHaveLength(2);
      expect(stub.messages[1]!.to[0]).toContain(`lu@${o.slug}.test`);
      expect(stub.messages[1]!.data).toContain(`/help/tickets/${t.id}`);
      // French, the member's language.
      expect(stub.messages[1]!.data).toMatch(/Bonjour/);
      // Without a language of their own, the reporter is written to in English (not German).
      await sql`update users set locale = null where account_id = ${o.member.accountId as string}`;
      await sql`update accounts set locale = null where id = ${o.member.accountId as string}`;
      await call("ticket_reply", o.admin, t.id, "And once more.", false);
      await ticketMailRound(db, config);
      expect(stub.messages).toHaveLength(3);
      expect(stub.messages[2]!.data).toMatch(/Hello Lu Member/);
      expect(stub.messages[2]!.data).not.toMatch(/Hallo/);
      const [line] = await sql<
        { sentAt: Date | null }[]
      >`select sent_at from platform.ticket_mail_outbox where ticket_id = ${t.id} order by id desc limit 1`;
      expect(line!.sentAt).not.toBeNull();
    } finally {
      await stub.close();
      await sql`delete from mail_settings`;
    }
  });

  it("renders every kind in the six languages", () => {
    for (const lang of ["de", "en", "fr", "es", "it", "et"] as const) {
      for (const kind of ["ticket_new", "ticket_reply", "ticket_update"] as const) {
        const m = renderTicketMail(kind, lang, "A@B.test", {
          name: "Pat",
          organisation: "Org",
          topic: "#1 Hi",
          when: "x",
          link: "https://p.test/t",
          replyable: false,
          site: "Academy",
        });
        expect(m.to).toBe("a@b.test");
        expect(m.subject.length).toBeGreaterThan(3);
        expect(m.html).toContain("https://p.test/t");
      }
    }
  });
});

describe("the console's signed links to ticket files", () => {
  it("signs a link the portal checks, for five minutes", () => {
    const now = Date.now();
    const url = new URL(fileLink(consoleKey, "https://api.academy.test", "f-1", now));
    const exp = Number(url.searchParams.get("exp"));
    const sig = url.searchParams.get("sig") ?? "";
    expect(fileLinkValid(consoleKey, "f-1", exp, sig, now)).toBe(true);
    expect(fileLinkValid(consoleKey, "f-2", exp, sig, now)).toBe(false);
    expect(fileLinkValid(Buffer.alloc(32, 1), "f-1", exp, sig, now)).toBe(false);
    expect(fileLinkValid(consoleKey, "f-1", exp, sig, now + 6 * 60_000)).toBe(false);
    expect(fileLinkValid(consoleKey, "f-1", exp + 3600, signFile(consoleKey, "f-1", exp + 3600), now)).toBe(false);
  });
});
