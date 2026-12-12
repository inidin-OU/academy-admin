// Exercises “the platform's mail in the console (ADR 0002, 0003)” with in-process HTTP requests.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { importPortalMail, MailSettings, parsePortalEnv, resealMail, senderState, splitSmtpUrl } from "../src/mail.js";
import { hintOf, isMailSealed, loopbackHost, notReady, openMail, privateHost, reasonOf } from "../src/mail-send.js";
import { sealSecret } from "../src/org-audit.js";
import { connect } from "./db.js";
import { smtpStub } from "./smtp-stub.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

/*
 * The platform's mail, set in the console (its ADR 0002 and 0003): one SMTP server or Microsoft 365
 * with their secrets sealed under the mail key, TLS required except on this machine (ADR 0030), each
 * application's last send, the test sent by the console itself, the re-seal of what the console's old
 * key sealed, and the one-time import of the portal's settings file.
 */
const consoleKey = Buffer.alloc(32, 9);
const mailKey = Buffer.alloc(32, 7);
const config = { ...loadConfig(), logLevel: "silent" as const, consoleKey, mailKey };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `m${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Mail ${n}`, roles);
  const origin = config.origin;
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    email,
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
  };
}

const base = {
  fromAddress: "No-Reply@Academy.example",
  fromName: "Academy",
};
const smtp = { host: "smtp.example.test", port: 465, tls: "implicit", user: "user" };
const clear = async () => {
  await sql`delete from mail_settings`;
  await sql`update mail_senders set route = null, last_ok_at = null, last_error = null, last_error_at = null, reported_at = null`;
};

describe("the platform's mail in the console (ADR 0002, 0003)", () => {
  it("saves both ways with their secrets sealed under the mail key, never shows them, and keeps them when left empty", async () => {
    await clear();
    const ops = await member(["operations"]);
    expect((await ops.get("/api/mail")).json()).toMatchObject({
      settings: null,
      notReady: null,
      canSeal: true,
      senders: [{ app: "console", state: "unknown" }, { app: "portal" }, { app: "site" }],
    });
    expect((await ops.put("/api/mail", { ...base, route: "smtp" })).json().error).toBe("smtp_required");
    expect((await ops.put("/api/mail", { ...base, route: "smtp", smtp })).json().error).toBe("smtp_password_required");

    const saved = await ops.put("/api/mail", { ...base, route: "smtp", smtp: { ...smtp, password: "sm@rt-secret" } });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toMatchObject({
      notReady: null,
      settings: {
        route: "smtp",
        fromAddress: "no-reply@academy.example",
        smtp: { host: "smtp.example.test", port: 465, tls: "implicit", user: "user", passwordSet: true },
      },
    });
    expect(saved.body).not.toContain("sm@rt-secret");
    const [row] = await sql<
      { smtpPassword: Buffer; updatedBy: string | null }[]
    >`select smtp_password, updated_by from mail_settings`;
    expect(isMailSealed(row!.smtpPassword)).toBe(true);
    expect(openMail(mailKey, row!.smtpPassword)).toBe("sm@rt-secret");
    expect(row!.updatedBy).not.toBeNull();

    // The same server and user without a password keep it; another user needs a new one.
    expect(
      (await ops.put("/api/mail", { ...base, route: "smtp", smtp: { ...smtp, port: 587, tls: "starttls" } }))
        .statusCode,
    ).toBe(200);
    expect(
      openMail(
        mailKey,
        (await sql<{ smtpPassword: Buffer }[]>`select smtp_password from mail_settings`)[0]!.smtpPassword,
      ),
    ).toBe("sm@rt-secret");
    expect(
      (await ops.put("/api/mail", { ...base, route: "smtp", smtp: { ...smtp, user: "other" } })).json().error,
    ).toBe("smtp_password_required");

    // Microsoft 365 beside it: the SMTP server stays as saved.
    const m365 = {
      tenantId: "contoso.onmicrosoft.com",
      clientId: "0F1E2D3C-4B5A-6978-8796-A5B4C3D2E1F0",
      sender: "Mail@Academy.example",
    };
    expect((await ops.put("/api/mail", { ...base, route: "m365", m365 })).json().error).toBe("m365_secret_required");
    const both = (
      await ops.put("/api/mail", { ...base, route: "m365", m365: { ...m365, clientSecret: "client secret value" } })
    ).json();
    expect(both).toMatchObject({
      notReady: null,
      settings: {
        m365: { clientId: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0", sender: "mail@academy.example", secretSet: true },
        smtp: { host: "smtp.example.test", passwordSet: true },
      },
    });
    expect(JSON.stringify(both)).not.toContain("client secret value");
    const [kept] = await sql<{ m365ClientSecret: Buffer }[]>`select m365_client_secret from mail_settings`;
    expect(openMail(mailKey, kept!.m365ClientSecret)).toBe("client secret value");

    // What goes into headers is refused when it isn't a plain value; TLS anywhere but on this machine, the
    // private network too (ADR 0030);
    // the answers' settings are the Answers tab's (ADR 0006).
    for (const bad of [
      { ...base, route: "smtp", replyDomain: "academy.example" },
      { ...base, route: "smtp", fromName: "Academy\r\nBcc: x@y" },
      { ...base, route: "smtp", smtp: { ...smtp, host: "smtp.example.test\nRCPT TO:<x>" } },
      { ...base, route: "smtp", smtp: { ...smtp, tls: "none", password: "p" } },
      { ...base, route: "smtp", smtp: { ...smtp, host: "8.8.8.8", tls: "none", password: "p" } },
      { ...base, route: "smtp", smtp: { host: "10.20.30.5", port: 25, tls: "none", user: "" } },
      { ...base, route: "relay" },
    ]) {
      const res = await ops.put("/api/mail", bad);
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
    }
    // On this machine it may go without TLS (a local relay).
    const plain = await ops.put("/api/mail", {
      ...base,
      route: "smtp",
      smtp: { host: "127.0.0.1", port: 25, tls: "none", user: "" },
    });
    expect(plain.statusCode, plain.body).toBe(200);
    expect(plain.json().settings.smtp).toMatchObject({
      host: "127.0.0.1",
      tls: "none",
      user: null,
      passwordSet: false,
      privateHost: true,
    });

    // Every save is in the console's log, without a secret.
    const log = await db.admin<
      { detail: Record<string, unknown> }[]
    >`select detail from admin.audit where action = 'mail_settings_saved' order by at desc limit 10`;
    expect(log.length).toBeGreaterThan(3);
    expect(JSON.stringify(log)).not.toMatch(/secret value|sm@rt/);
  }, 60_000);

  it("sends the test itself and notes its own last send, also a failure, without addresses", async () => {
    await clear();
    const ops = await member(["operations"]);
    const stub = await smtpStub();
    try {
      await ops.put("/api/mail", {
        ...base,
        route: "smtp",
        smtp: { host: "127.0.0.1", port: stub.port, tls: "none", user: "" },
      });
      const res = await ops.post("/api/mail/test");
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toEqual({ ok: true, route: "smtp" });
      expect(stub.messages).toHaveLength(1);
      expect(stub.messages[0]!.to[0]).toContain(ops.email);
      expect(stub.messages[0]!.data).toMatch(/^From: "?Academy"? <no-reply@academy\.example>/m);
      const view = (await ops.get("/api/mail")).json();
      expect(view.senders.find((s: { app: string }) => s.app === "console")).toMatchObject({
        route: "smtp",
        state: "ok",
        lastError: null,
      });
    } finally {
      await stub.close();
    }
    const refusing = await smtpStub({ refuse: true });
    try {
      await ops.put("/api/mail", {
        ...base,
        route: "smtp",
        smtp: { host: "127.0.0.1", port: refusing.port, tls: "none", user: "" },
      });
      const res = await ops.post("/api/mail/test");
      expect(res.statusCode).toBe(502);
      expect(res.json().error).toBe("mail_failed");
      const line = (await ops.get("/api/mail")).json().senders.find((s: { app: string }) => s.app === "console");
      expect(line).toMatchObject({ state: "failing" });
      expect(line.lastError).not.toContain("@");
    } finally {
      await refusing.close();
    }
    const viewer = await member(["auditor"]);
    expect((await viewer.post("/api/mail/test")).statusCode).toBe(403);
    expect((await viewer.put("/api/mail", { ...base, route: "smtp" })).statusCode).toBe(403);
  }, 60_000);

  it("checks the saved SMTP server without sending, and says what a relay without STARTTLS needs", async () => {
    await clear();
    const ops = await member(["operations"]);
    // A local Postfix without TLS, as production had on 27.11.2026: STARTTLS refused with 502.
    const relay = await smtpStub({ noStarttls: true });
    try {
      const local = { host: "127.0.0.1", port: relay.port, user: "" };
      await ops.put("/api/mail", { ...base, route: "smtp", smtp: { ...local, tls: "starttls" } });
      const failing = await ops.post("/api/mail/check");
      expect(failing.statusCode, failing.body).toBe(200);
      expect(failing.json()).toMatchObject({ ok: false, checked: true, hint: "starttls_missing_local" });
      expect(failing.json().reason).toMatch(/STARTTLS/);
      expect(relay.messages).toHaveLength(0);

      // The portal reports the same failure: the Applications tab explains it there too.
      await sql`select platform.mail_report_portal('smtp', false, ${failing.json().reason})`;
      const portal = (await ops.get("/api/mail")).json().senders.find((s: { app: string }) => s.app === "portal");
      expect(portal).toMatchObject({ state: "failing", hint: "starttls_missing_local" });

      // Without TLS (allowed on this machine) the same relay takes the connection.
      await ops.put("/api/mail", { ...base, route: "smtp", smtp: { ...local, tls: "none" } });
      expect((await ops.post("/api/mail/check")).json()).toEqual({ ok: true, checked: true, reason: null, hint: null });
      expect(relay.messages).toHaveLength(0);
    } finally {
      await relay.close();
    }
    // Nothing saved: nothing to connect to, and the answer says why.
    await clear();
    expect((await ops.post("/api/mail/check")).json()).toMatchObject({ ok: false, checked: false, hint: null });
    expect((await (await member(["auditor"])).post("/api/mail/check")).statusCode).toBe(403);
  }, 60_000);

  it("lets the portal and the site each report only their own line", async () => {
    await clear();
    const fn = await sql<{ name: string; secdef: boolean; public: boolean }[]>`
      select p.proname as name, p.prosecdef as secdef, has_function_privilege('public', p.oid, 'execute') as public
      from pg_proc p where p.pronamespace = 'platform'::regnamespace and p.proname like 'mail_report%' order by 1`;
    expect(fn).toEqual([
      { name: "mail_report", secdef: true, public: false },
      { name: "mail_report_portal", secdef: true, public: false },
      { name: "mail_report_site", secdef: true, public: false },
    ]);
    await sql`select platform.mail_report_portal('m365', false, ${"refused for a@b.example\r\nnext"})`;
    await sql`select platform.mail_report_site('smtp', true, null)`;
    const rows = await sql<
      { app: string; route: string | null; lastError: string | null; lastOkAt: Date | null }[]
    >`select app, route, last_error, last_ok_at from mail_senders order by app`;
    expect(rows[0]).toMatchObject({ app: "console", route: null, lastOkAt: null });
    expect(rows[1]).toMatchObject({
      app: "portal",
      route: "m365",
      lastOkAt: null,
      lastError: "refused for a@b.example next",
    });
    expect(rows[2]!.lastOkAt).not.toBeNull();
    // The core role can't call the portal's or the site's function (only the writer and the site's reader can).
    await expect(db.core`select platform.mail_report_portal('smtp', true, null)`).rejects.toMatchObject({
      code: "42501",
    });
  });

  it("seals the old values again under the mail key once, and splits the old SMTP address", async () => {
    await clear();
    await sql`insert into mail_settings (id, route, smtp_url, smtp_host, m365_tenant_id, m365_client_id, m365_sender, m365_client_secret, from_address, from_name)
      values (true, 'smtp', ${sealSecret(consoleKey, "smtps://us%40er:p%40ss@smtp.old.test:2465")}, 'smtp.old.test', 't.example', '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0',
        'm@old.test', ${sealSecret(consoleKey, "old m365 secret")}, 'no-reply@old.test', 'Old')`;
    expect(await resealMail(db.admin, { consoleKey, mailKey: null })).toBe("waiting");
    expect(notReady((await import("../src/mail-send.js").then((m) => m.readMailSettings(sql)))!, mailKey)).toMatch(
      /re-sealed/,
    );
    expect(await resealMail(db.admin, { consoleKey, mailKey })).toBe("resealed");
    const [s] = await sql<
      {
        smtpUrl: Buffer | null;
        smtpHost: string;
        smtpPort: number;
        smtpTls: string;
        smtpUser: string;
        smtpPassword: Buffer;
        m365ClientSecret: Buffer;
      }[]
    >`
      select smtp_url, smtp_host, smtp_port, smtp_tls, smtp_user, smtp_password, m365_client_secret from mail_settings`;
    expect(s).toMatchObject({
      smtpUrl: null,
      smtpHost: "smtp.old.test",
      smtpPort: 2465,
      smtpTls: "implicit",
      smtpUser: "us@er",
    });
    expect(openMail(mailKey, s!.smtpPassword)).toBe("p@ss");
    expect(openMail(mailKey, s!.m365ClientSecret)).toBe("old m365 secret");
    expect(await resealMail(db.admin, { consoleKey, mailKey })).toBe("nothing");
    await clear();
  });

  it("takes the portal's settings file over once, sealed under the mail key, and never over saved settings", async () => {
    await clear();
    const env = parsePortalEnv(
      [
        "SMTP_URL=smtps://user:env-secret@smtp.env.test:465",
        'MAIL_FROM="Test Academy <No-Reply@Env.test>"',
        "MAIL_REPLY_DOMAIN=Academy.Env.test",
        "MAIL_LMTP_PORT=10024",
        "MAIL_INBOUND_AUTHSERV_ID=mx.env.test",
        "DATABASE_URL=postgres://never@read/x",
      ].join("\r\n"),
    );
    expect(env).not.toHaveProperty("DATABASE_URL");
    expect(await importPortalMail(db.core, mailKey, {})).toBe("nothing");
    await expect(importPortalMail(db.core, null, env)).rejects.toThrow(/MAIL_SETTINGS_KEY/);
    expect(await importPortalMail(db.core, mailKey, env)).toBe("imported");
    const [s] = await sql<
      {
        route: string;
        smtpHost: string;
        smtpPort: number;
        smtpTls: string;
        smtpUser: string;
        smtpPassword: Buffer;
        fromAddress: string;
        fromName: string;
        replyDomain: string;
        repliesByEmail: boolean;
        inboundAuthservId: string;
        answersAddress: string;
      }[]
    >`
      select route, smtp_host, smtp_port, smtp_tls, smtp_user, smtp_password, from_address, from_name, reply_domain, replies_by_email, inbound_authserv_id, answers_address from mail_settings`;
    expect(s).toMatchObject({
      route: "smtp",
      smtpHost: "smtp.env.test",
      smtpPort: 465,
      smtpTls: "implicit",
      smtpUser: "user",
      fromAddress: "no-reply@env.test",
      fromName: "Test Academy",
      replyDomain: "academy.env.test",
      repliesByEmail: true,
      inboundAuthservId: "mx.env.test",
      answersAddress: "support@academy.env.test",
    });
    expect(openMail(mailKey, s!.smtpPassword)).toBe("env-secret");
    expect(await importPortalMail(db.core, mailKey, { ...env, SMTP_URL: "smtp://other@x.test" })).toBe("kept");

    // Microsoft 365 wins over SMTP.
    await clear();
    const m365 = {
      M365_TENANT_ID: "t.example",
      M365_CLIENT_ID: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0",
      M365_CLIENT_SECRET: "m365-secret",
      M365_SENDER: "Mail@Env.test",
    };
    expect(await importPortalMail(db.core, mailKey, { ...env, ...m365 })).toBe("imported");
    expect(
      (await sql<{ route: string; fromAddress: string }[]>`select route, from_address from mail_settings`)[0],
    ).toMatchObject({ route: "m365", fromAddress: "mail@env.test" });
    await clear();
  }, 60_000);

  it("knows the private network, the old address's parts and the senders' state", () => {
    for (const h of [
      "127.0.0.1",
      "10.20.30.5",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "localhost",
      "::1",
      "[::1]",
      "fd12:3456::1",
      "fc00::1",
    ])
      expect(privateHost(h), h).toBe(true);
    for (const h of [
      "8.8.8.8",
      "172.32.0.1",
      "172.15.0.1",
      "192.169.0.1",
      "smtp.example.test",
      "10.example.test",
      "fe80::1",
      "2001:db8::1",
    ])
      expect(privateHost(h), h).toBe(false);
    // Without TLS only on this machine (ADR 0030).
    for (const h of ["127.0.0.1", "127.1.2.3", "localhost", "::1", "[::1]"]) expect(loopbackHost(h), h).toBe(true);
    for (const h of ["10.20.30.5", "192.168.1.1", "fd12:3456::1", "smtp.example.test", "128.0.0.1"])
      expect(loopbackHost(h), h).toBe(false);
    expect(splitSmtpUrl("smtp://u:p@h.test")).toEqual({
      host: "h.test",
      port: 587,
      tls: "starttls",
      user: "u",
      password: "p",
    });
    expect(splitSmtpUrl("smtps://h.test")).toEqual({
      host: "h.test",
      port: 465,
      tls: "implicit",
      user: null,
      password: null,
    });
    expect(splitSmtpUrl("http://h.test")).toBeNull();
    // An old smtp:// to a relay on this machine ran without STARTTLS where the relay offered none: it
    // stays without TLS instead of failing at the first message. In the private network it needs TLS.
    expect(splitSmtpUrl("smtp://localhost:25")).toMatchObject({ host: "localhost", port: 25, tls: "none" });
    expect(splitSmtpUrl("smtp://10.20.30.20:2525")).toMatchObject({ tls: "starttls" });
    expect(splitSmtpUrl("smtps://127.0.0.1")).toMatchObject({ tls: "implicit" });
    const smtpAt = (smtpHost: string, smtpTls: "implicit" | "starttls" | "none") =>
      ({ route: "smtp", smtpHost, smtpTls }) as const;
    const noStarttls = "Error upgrading connection with STARTTLS: 502 5.5.1 Error: command not implemented";
    expect(hintOf(noStarttls, smtpAt("localhost", "starttls"))).toBe("starttls_missing_local");
    expect(hintOf(noStarttls, smtpAt("smtp.example.test", "starttls"))).toBe("starttls_missing");
    expect(hintOf("ssl3_get_record:wrong version number", smtpAt("smtp.example.test", "implicit"))).toBe(
      "not_tls_from_start",
    );
    expect(hintOf(noStarttls, smtpAt("10.20.30.5", "starttls"))).toBe("starttls_missing");
    // A server without TLS 1.3 (ADR 0030), in OpenSSL's words.
    for (const r of ["tlsv1 alert protocol version", "unsupported protocol", "no protocols available"])
      expect(hintOf(r, smtpAt("smtp.example.test", "starttls")), r).toBe("tls_too_old");
    expect(hintOf("550 sender refused", smtpAt("localhost", "starttls"))).toBeNull();
    expect(hintOf(noStarttls, smtpAt("localhost", "none"))).toBeNull();
    expect(hintOf(noStarttls, { route: "m365", smtpHost: "localhost", smtpTls: "starttls" })).toBeNull();
    expect(
      MailSettings.safeParse({
        ...base,
        route: "smtp",
        smtp: { host: "Smtp.Example.TEST", port: 587, tls: "starttls", user: "" },
      }).data?.smtp?.host,
    ).toBe("smtp.example.test");
    expect(reasonOf(new Error("550 <x@y.example> refused\r\nmore"))).toBe("550 <(address)> refused more");
    const at = (m: number) => new Date(Date.now() - m * 60_000);
    expect(senderState(undefined)).toBe("unknown");
    expect(senderState({ lastOkAt: at(1), lastErrorAt: at(5) })).toBe("ok");
    expect(senderState({ lastOkAt: at(5), lastErrorAt: at(1) })).toBe("failing");
  });
});
