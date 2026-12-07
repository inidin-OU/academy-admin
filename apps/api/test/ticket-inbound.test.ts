// Exercises “what an answer by email must be (ADR 0006)” with temporary directories.
import { mkdtempSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { parseMail } from "../src/mime.js";
import { addressParts, automatic, dmarcPassed, inboundRound, stripQuoted, tokenOf } from "../src/ticket-inbound.js";
import { connect } from "./db.js";

/*
 * Answers to tickets by email, received by the console (its ADR 0006): what a mail must be to count,
 * and a round over a Maildir end to end (taken into its ticket, refused, deleted either way).
 */
const mailKey = Buffer.alloc(32, 7);
const config = { ...loadConfig(), logLevel: "silent" as const, mailKey };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
});
afterAll(async () => {
  await end();
});

const mail = (lines: string[]) => Buffer.from(lines.join("\r\n"));
const passing =
  "Authentication-Results: mx.academy.test; spf=pass smtp.mailfrom=b.example; dmarc=pass header.from=b.example";

describe("what an answer by email must be (ADR 0006)", () => {
  it("finds the token in a plus address of the configured address, and nothing else", async () => {
    const a = addressParts("support@academy.test")!;
    const m = (to: string) => parseMail(mail([`To: ${to}`, "From: x@b.example", "", "hi"]));
    expect(tokenOf(await m("Support <support+abcdefghijklmnopqrst@academy.test>"), a)).toBe("abcdefghijklmnopqrst");
    expect(tokenOf(await m("support+abcdefghijklmnopqrst@academy.test.evil.example"), a)).toBeNull();
    expect(tokenOf(await m("other+abcdefghijklmnopqrst@academy.test"), a)).toBeNull();
    expect(tokenOf(await m("support+short@academy.test"), a)).toBeNull();
    expect(addressParts("not an address")).toBeNull();
  });

  it("takes DMARC only from the topmost header of the configured server, and Exchange's for Microsoft 365", async () => {
    const forged = await parseMail(
      mail([passing.replace("dmarc=pass", "dmarc=fail"), passing, "From: x@b.example", "", "hi"]),
    );
    expect(dmarcPassed(forged, "mx.academy.test", "maildir")).toBe(false);
    const ok = await parseMail(mail([passing, "From: x@b.example", "", "hi"]));
    expect(dmarcPassed(ok, "mx.academy.test", "imap")).toBe(true);
    expect(dmarcPassed(ok, null, "imap")).toBe(false);
    const exchange = await parseMail(
      mail([
        "Authentication-Results: spf=pass (sender IP is 1.2.3.4) smtp.mailfrom=b.example; dkim=pass header.d=b.example;dmarc=pass action=none header.from=b.example;compauth=pass",
        "From: x@b.example",
        "",
        "hi",
      ]),
    );
    expect(dmarcPassed(exchange, null, "m365")).toBe(true);
  });

  it("drops automatic replies, bounces and attachments, reads quoted-printable and keeps the answer above the quote", async () => {
    expect(automatic(await parseMail(mail(["From: x@b.example", "Auto-Submitted: auto-replied", "", "away"])))).toBe(
      true,
    );
    expect(automatic(await parseMail(mail(["From: MAILER-DAEMON@b.example", "", "bounce"])))).toBe(true);
    const m = await parseMail(
      mail([
        "From: =?utf-8?Q?J=C3=BCrgen?= <J@B.example>",
        "Content-Type: text/plain; charset=utf-8",
        "Content-Transfer-Encoding: quoted-printable",
        "",
        "Gr=C3=BC=C3=9Fe",
        "",
        "Am Montag schrieb Support <s@x>:",
        "> old",
      ]),
    );
    expect(m.from).toBe("j@b.example");
    expect(stripQuoted(m.text)).toBe("Grüße");
    // An attachment is counted, never kept (mailparser, ADR 0006).
    const withFile = await parseMail(
      mail([
        "From: x@b.example",
        "Content-Type: multipart/mixed; boundary=b1",
        "",
        "--b1",
        "Content-Type: text/plain; charset=utf-8",
        "",
        "See the file.",
        "--b1",
        "Content-Type: application/pdf",
        "Content-Disposition: attachment; filename=a.pdf",
        "Content-Transfer-Encoding: base64",
        "",
        "JVBERi0xLjQK",
        "--b1--",
      ]),
    );
    expect(withFile).toMatchObject({ text: "See the file.", attachments: 1 });
  });
});

describe("a round over a Maildir (ADR 0006)", () => {
  it("writes the answer into its ticket, refuses a stranger, and deletes both mails", async () => {
    const dir = mkdtempSync(join(tmpdir(), "maildir-"));
    for (const sub of ["new", "cur", "tmp"]) mkdirSync(join(dir, sub));
    const slug = `in-${Date.now()}`;
    const [t] = await sql<{ id: string }[]>`insert into tenants (slug, name) values (${slug}, 'Org in') returning id`;
    const [acc] = await sql<
      { id: string }[]
    >`insert into accounts (email, name, tenant_id) values (${`lu@${slug}.test`}, 'Lu', ${t!.id}) returning id`;
    const [u] = await sql<
      { id: string }[]
    >`insert into users (tenant_id, email, name, roles, account_id) values (${t!.id}, ${`lu@${slug}.test`}, 'Lu', '{student}', ${acc!.id}) returning id`;
    const viewer = {
      accountId: acc!.id,
      userId: u!.id,
      tenantId: t!.id,
      orgAdmin: false,
      platformLearner: false,
      name: "Lu",
    };
    const [o] = await sql<
      { r: { id: string } }[]
    >`select platform.ticket_open(${sql.json(viewer)}, ${sql.json({ subject: "Help", category: "access", priority: "normal", body: "Hi", context: {} })}) as r`;
    const ticketId = o!.r.id;
    await sql`insert into platform.support_ticket_mail_tokens (token, ticket_id, account_id, user_id, side, email)
      values ('inboundtokenabcdefghi', ${ticketId}, ${acc!.id}, ${u!.id}, 'reporter', ${`lu@${slug}.test`})`;
    await sql`delete from mail_settings`;
    await sql`insert into mail_settings (route, smtp_host, smtp_port, smtp_tls, from_address, answers_mode, answers_address, maildir_path, inbound_authserv_id)
      values ('smtp', '127.0.0.1', 25, 'none', 'no-reply@academy.test', 'maildir', 'support@academy.test', ${dir}, 'mx.academy.test')`;
    const to = "support+inboundtokenabcdefghi@academy.test";
    writeFileSync(
      join(dir, "new", "1.mail"),
      mail([
        passing,
        `From: Lu <lu@${slug}.test>`,
        `To: ${to}`,
        "Subject: Re",
        "",
        "Thanks, it works.",
        "",
        "On Monday, Support wrote:",
        "> old",
      ]),
    );
    writeFileSync(
      join(dir, "new", "2.mail"),
      mail([passing, "From: stranger@b.example", `To: ${to}`, "Subject: Re", "", "Let me in"]),
    );
    const logged: { action: string; detail: Record<string, unknown> }[] = [];
    const out = await inboundRound(db, config, async (action, detail) => {
      logged.push({ action, detail });
    });
    expect(out).toEqual({ taken: 1, refused: 1 });
    expect(readdirSync(join(dir, "new"))).toEqual([]);
    const msgs = await sql<
      { body: string }[]
    >`select body from platform.support_ticket_messages where ticket_id = ${ticketId} order by created_at`;
    expect(msgs.map((m) => m.body)).toEqual(["Hi", "Thanks, it works."]);
    expect(logged).toEqual([
      { action: "ticket_mail_refused", detail: { reason: "refused: sender", size: expect.any(Number) } },
    ]);
    expect(JSON.stringify(logged)).not.toContain("stranger");
    await sql`delete from mail_settings`;
  }, 60_000);
});
