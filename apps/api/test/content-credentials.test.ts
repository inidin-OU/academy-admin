// Exercises “checking a chain as C2PA wants it” with in-process HTTP requests.
import { generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { checkChain } from "../src/content-credentials.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { openSecret } from "../src/org-audit.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

// No real DNS for the key service's name: it answers with one public address on every machine, offline too.
vi.mock("node:dns/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:dns/promises")>();
  const lookup = ((host: string, options: object) =>
    host.endsWith(".okms.ovh.net")
      ? Promise.resolve([{ address: "51.210.0.10", family: 4 }])
      : real.lookup(host, options)) as typeof real.lookup;
  return { ...real, lookup, default: { ...real, lookup } };
});

/**
 * How the portal signs Content Credentials (the portal's ADR 0364): the key service and the access
 * to it, the chain, the time-stamp authority; set by the platform's admins only, the access sealed
 * for the portal, and no signing key anywhere. What the console wants from the portal it asks in the row.
 */

// The portal's throwaway test CA and signer (P-256, its test/fixtures/c2pa-test-ca.ts): trusted by nobody.
const CHAIN = `-----BEGIN CERTIFICATE-----
MIICIjCCAcmgAwIBAgIUPXHKNmDAbm3nYyBzpPnsJdoTSFUwCgYIKoZIzj0EAwIw
VDELMAkGA1UEBhMCVVMxHjAcBgNVBAoMFUV4YW1wbGUgVGVzdCBPcGVyYXRvcjEl
MCMGA1UEAwwcQWNhZGVteSB0ZXN0IENBICh0ZXN0cyBvbmx5KTAeFw0yNjEyMDcw
NzQyMDhaFw00NjEyMDEwNzQyMDhaMFgxCzAJBgNVBAYTAlVTMR4wHAYDVQQKDBVF
eGFtcGxlIFRlc3QgT3BlcmF0b3IxKTAnBgNVBAMMIEFjYWRlbXkgdGVzdCBzaWdu
ZXIgKHRlc3RzIG9ubHkpMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEXy2cxwTI
yTRGVvJvhpoYH0C7deWFxDardDgskYNgy7M2AgWPDF07ajyKCs47xIq1QqQ1iEdh
8cKd8RqUZHaSBqN1MHMwDAYDVR0TAQH/BAIwADAOBgNVHQ8BAf8EBAMCB4AwEwYD
VR0lBAwwCgYIKwYBBQUHAwQwHQYDVR0OBBYEFPCc8qF6ski8LzWqXQB9Qz8ENec0
MB8GA1UdIwQYMBaAFHKmgCq3J8cML7VbItRYQTe4JkQLMAoGCCqGSM49BAMCA0cA
MEQCIFe8wl+C9B7rhTqzsknWG1zol20hpyb1hFfeIhSQrJNPAiBVTDnfb2a+QV9u
VT1gNLVnJ0OE+k9C93KupJH10KRgJQ==
-----END CERTIFICATE-----
-----BEGIN CERTIFICATE-----
MIICDDCCAbOgAwIBAgIUVmwRplPhhEVWcgg9UqQvePA7SLAwCgYIKoZIzj0EAwIw
VDELMAkGA1UEBhMCVVMxHjAcBgNVBAoMFUV4YW1wbGUgVGVzdCBPcGVyYXRvcjEl
MCMGA1UEAwwcQWNhZGVteSB0ZXN0IENBICh0ZXN0cyBvbmx5KTAeFw0yNjEyMDcw
NzQyMDdaFw00NjEyMDIwNzQyMDdaMFQxCzAJBgNVBAYTAlVTMR4wHAYDVQQKDBVF
eGFtcGxlIFRlc3QgT3BlcmF0b3IxJTAjBgNVBAMMHEFjYWRlbXkgdGVzdCBDQSAo
dGVzdHMgb25seSkwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAATwwt6KjNMfhk7L
VysdeLXbjKfLgFkf7ORPRwWwhsqsz9gBfpnQdfXRNXPElZB3Tc48en8PJYTYb6q2
sYLxruzEo2MwYTAdBgNVHQ4EFgQUcqaAKrcnxwwvtVsi1FhBN7gmRAswHwYDVR0j
BBgwFoAUcqaAKrcnxwwvtVsi1FhBN7gmRAswDwYDVR0TAQH/BAUwAwEB/zAOBgNV
HQ8BAf8EBAMCAQYwCgYIKoZIzj0EAwIDRwAwRAIgFDq4KQf9eomzOhsu3/hiSdQH
zEG1eFeh+r3A1sVYQ9wCIGFYeDkQ5CfNsrLqzk8wBU2G8iOeCaPM4HFtLs/1pw2y
-----END CERTIFICATE-----`;
const KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgyloBRusCvgIywhYA
POpYMxgDJ1nUOa+WNSFZGSzTFrahRANCAARfLZzHBMjJNEZW8m+GmhgfQLt15YXE
Nqt0OCyRg2DLszYCBY8MXTtqPIoKzjvEirVCpDWIR2Hxwp3xGpRkdpIG
-----END PRIVATE KEY-----`;
const [SIGNER, CA] = CHAIN.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)!;

const consoleKey = Buffer.alloc(32, 7);
const config = { ...loadConfig(), logLevel: "silent" as const, consoleKey };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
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
beforeEach(async () => {
  await sql`delete from platform_content_credentials_settings`;
});

async function member(roles: Role[]) {
  const email = `c${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
    post: (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    del: (url: string) => app.inject({ method: "DELETE", url, headers: { cookie, origin } }),
  };
}

describe("checking a chain as C2PA wants it", () => {
  it("takes the signer with its CA", () => {
    const c = checkChain(CHAIN, new Date("2027-01-01"));
    expect(c).toMatchObject({
      subject: expect.stringContaining("Academy test signer"),
      issuer: expect.stringContaining("Academy test CA"),
    });
    expect(c.chain.match(/BEGIN CERTIFICATE/g)).toHaveLength(2);
    // fixed clock: the test certificate's own end, in UTC
    expect(c.notAfter.getUTCFullYear()).toBe(2046);
  });

  it("names what is wrong", () => {
    const at = new Date("2027-01-01");
    expect(() => checkChain([CA, SIGNER].join("\n"), at)).toThrow(/is a CA/);
    expect(() => checkChain("no certificate here, just text of some length to pass the minimum check", at)).toThrow(
      /no certificate/,
    );
    expect(() => checkChain(CHAIN, new Date("2050-01-01"))).toThrow(/expired/);
    expect(() => checkChain(CHAIN, new Date("2020-01-01"))).toThrow(/valid only from/);
    expect(() => checkChain([SIGNER, SIGNER].join("\n"), at)).toThrow(/was not issued by/);
  });
});

describe("how the portal signs, in the console", () => {
  const OKMS = {
    endpoint: "https://eu-west-rbx.okms.ovh.net",
    okmsId: "11111111-2222-4333-8444-555555555555",
    keyId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  };
  const base = { mode: "test", keySource: "okms", tsaUrl: null, compress: true };

  it("is set by admins only, the access sealed for the portal and never shown", async () => {
    const admin = await member(["admin"]);
    const ops = await member(["operations"]);
    const support = await member(["support"]);
    expect((await support.get("/api/content-credentials")).statusCode).toBe(403);
    expect((await ops.get("/api/content-credentials")).json()).toEqual({ settings: null });
    expect((await ops.put("/api/content-credentials", { ...base, keySource: "server" })).statusCode).toBe(403);

    // No address of the server's own network, also not written another way.
    for (const tsaUrl of [
      "https://localhost./tsa",
      "https://foo.local./tsa",
      "https://[::ffff:127.0.0.1]/tsa",
      "https://[::ffff:10.0.0.1]/",
      "https://[::]/",
      "https://100.64.0.1/",
      "https://198.18.0.1/",
      "https://224.0.0.1/",
      "http://127.0.0.1:8080/",
    ]) {
      const refused = await admin.put("/api/content-credentials", {
        mode: "test",
        keySource: "server",
        tsaUrl,
        compress: false,
      });
      expect([refused.statusCode, refused.json().error], tsaUrl).toEqual([400, "credentials_invalid"]);
    }

    // The server's own key, with a time-stamp authority and its API key.
    const own = await admin.put("/api/content-credentials", {
      mode: "test",
      keySource: "server",
      tsaUrl: "http://timestamp.example.com/tsa",
      tsaHeader: "X-Api-Key: tsa-secret-value",
      compress: false,
    });
    expect(own.statusCode, own.body).toBe(200);
    expect(own.json().settings).toMatchObject({
      mode: "test",
      keySource: "server",
      okms: null,
      chain: null,
      tsaUrl: "http://timestamp.example.com/tsa",
      hasTsaHeader: true,
      compress: false,
      state: "pending",
    });
    // Taking signed files in stays off unless sent (the portal's ADR 0385).
    expect(own.json().settings.ingestSigned).toBe(false);
    const ingest = await admin.put("/api/content-credentials", {
      mode: "test",
      keySource: "server",
      tsaUrl: "http://timestamp.example.com/tsa",
      compress: false,
      ingestSigned: true,
    });
    expect(ingest.json().settings).toMatchObject({ ingestSigned: true, hasTsaHeader: true });
    expect(own.body).not.toContain("tsa-secret-value");
    const [tsa] = await sql<{ tsaHeader: Buffer }[]>`select tsa_header from platform_content_credentials_settings`;
    expect(openSecret(consoleKey, tsa!.tsaHeader)).toBe("X-Api-Key: tsa-secret-value");

    // The key service: nothing without its access key, and the key has to be the certificate's.
    const other = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString();
    const noKey = await admin.put("/api/content-credentials", { ...base, okms: { ...OKMS, clientCert: SIGNER } });
    expect(noKey.statusCode).toBe(400);
    expect(noKey.json().message).toMatch(/access key is needed/);
    expect(
      (
        await admin.put("/api/content-credentials", {
          ...base,
          okms: { ...OKMS, clientCert: SIGNER, clientKey: other },
        })
      ).json().message,
    ).toMatch(/doesn't belong/);
    for (const endpoint of [
      "http://eu-west-rbx.okms.ovh.net",
      "https://127.0.0.1:8443",
      "https://kms.internal",
      "https://user:pw@eu-west-rbx.okms.ovh.net",
    ]) {
      expect(
        (
          await admin.put("/api/content-credentials", {
            ...base,
            okms: { ...OKMS, endpoint, clientCert: SIGNER, clientKey: KEY },
          })
        ).statusCode,
        endpoint,
      ).toBe(400);
    }
    const put = await admin.put("/api/content-credentials", {
      ...base,
      okms: { ...OKMS, clientCert: SIGNER, clientKey: KEY },
    });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json().settings).toMatchObject({
      keySource: "okms",
      okms: { ...OKMS, hasClientKey: true, access: { subject: expect.stringContaining("test signer") } },
      tsaUrl: null,
      hasTsaHeader: false,
      compress: true,
      state: "pending",
    });
    expect(put.body).not.toContain("PRIVATE KEY");
    const [row] = await sql<
      { okmsClientKey: Buffer }[]
    >`select okms_client_key from platform_content_credentials_settings`;
    expect(row!.okmsClientKey.toString("latin1")).not.toContain("PRIVATE KEY");
    expect(openSecret(consoleKey, row!.okmsClientKey)).toContain("BEGIN PRIVATE KEY");

    // Saved again without the access key: the one that is set stays.
    const again = await admin.put("/api/content-credentials", {
      ...base,
      mode: "production",
      okms: { ...OKMS, clientCert: SIGNER },
    });
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json().settings).toMatchObject({ mode: "production", okms: { hasClientKey: true } });
    const [kept] = await sql<
      { okmsClientKey: Buffer }[]
    >`select okms_client_key from platform_content_credentials_settings`;
    expect(openSecret(consoleKey, kept!.okmsClientKey)).toContain("BEGIN PRIVATE KEY");

    // The portal writes back what it made of this version.
    await sql`update platform_content_credentials_settings set loaded_for = updated_at, loaded_at = now(), key_protection = 'HSM'`;
    expect((await ops.get("/api/content-credentials")).json().settings).toMatchObject({
      state: "active",
      keyProtection: "HSM",
    });
    await sql`update platform_content_credentials_settings set loaded_at = null, load_error = 'no certificate chain is set for the key yet'`;
    expect((await ops.get("/api/content-credentials")).json().settings).toMatchObject({
      state: "failed",
      loadError: expect.stringContaining("no certificate chain"),
    });

    expect((await ops.del("/api/content-credentials")).statusCode).toBe(403);
    expect((await admin.del("/api/content-credentials")).json()).toEqual({ settings: null });
    const log = await sql<{ action: string; details: Record<string, unknown> }[]>`
      select action, details from admin.audit_log where action like 'content_credentials%' order by at`.catch(
      () => [] as { action: string; details: Record<string, unknown> }[],
    );
    expect(JSON.stringify(log)).not.toContain("PRIVATE KEY");
    expect(JSON.stringify(log)).not.toContain("tsa-secret-value");
  }, 90_000);

  it("takes a chain for the key in the key service, and drops it when the key changes", async () => {
    const admin = await member(["admin"]);
    const ops = await member(["operations"]);
    // No key service yet: a chain has no key to belong to.
    await admin.put("/api/content-credentials", { ...base, keySource: "server" });
    expect((await admin.put("/api/content-credentials/chain", { certChain: CHAIN })).json().message).toMatch(
      /key service up first/,
    );
    await admin.put("/api/content-credentials", { ...base, okms: { ...OKMS, clientCert: SIGNER, clientKey: KEY } });
    expect((await ops.put("/api/content-credentials/chain", { certChain: CHAIN })).statusCode).toBe(403);
    const refused = await admin.put("/api/content-credentials/chain", { certChain: [CA, SIGNER].join("\n") });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error).toBe("credentials_invalid");
    const put = await admin.put("/api/content-credentials/chain", { certChain: CHAIN });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json().settings).toMatchObject({
      chain: { isTest: false, pem: expect.stringContaining("BEGIN CERTIFICATE") },
      state: "pending",
    });
    // Another mode: the chain stays. Another key: it goes, it was the old key's.
    expect(
      (
        await admin.put("/api/content-credentials", { ...base, mode: "off", okms: { ...OKMS, clientCert: SIGNER } })
      ).json().settings.chain,
    ).not.toBeNull();
    expect(
      (
        await admin.put("/api/content-credentials", {
          ...base,
          okms: { ...OKMS, keyId: "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee", clientCert: SIGNER },
        })
      ).json().settings.chain,
    ).toBeNull();
  }, 90_000);

  it("asks the portal in the row for a test chain and for a certificate request", async () => {
    const admin = await member(["admin"]);
    const ops = await member(["operations"]);
    const subject = { country: "EE", organization: "Example OU", commonName: "Example Academy" };
    expect((await admin.post("/api/content-credentials/test-chain", {})).statusCode).toBe(400);
    expect((await admin.post("/api/content-credentials/request", subject)).statusCode).toBe(400);
    await admin.put("/api/content-credentials", { ...base, okms: { ...OKMS, clientCert: SIGNER, clientKey: KEY } });
    expect((await ops.post("/api/content-credentials/test-chain", {})).statusCode).toBe(403);
    expect((await ops.post("/api/content-credentials/request", subject)).statusCode).toBe(403);

    expect((await admin.post("/api/content-credentials/test-chain", {})).json().settings.testChain).toEqual({
      pending: true,
      error: null,
    });
    // The portal answers: the chain is in, marked as a test.
    await sql`update platform_content_credentials_settings set cert_chain = ${CHAIN}, cert_is_test = true, test_chain_requested_at = null, updated_at = now()`;
    expect((await ops.get("/api/content-credentials")).json().settings).toMatchObject({
      chain: { isTest: true },
      testChain: { pending: false },
    });

    // A name in a certificate is plain ASCII.
    expect(
      (await admin.post("/api/content-credentials/request", { ...subject, organization: "Example OÜ" })).statusCode,
    ).toBe(400);
    expect((await admin.post("/api/content-credentials/request", { ...subject, country: "Estonia" })).statusCode).toBe(
      400,
    );
    const asked = await admin.post("/api/content-credentials/request", subject);
    expect(asked.json().settings.request).toMatchObject({ subject, state: "pending", pem: null });
    await sql`update platform_content_credentials_settings set csr_pem = '-----BEGIN CERTIFICATE REQUEST-----', csr_made_at = now()`;
    expect((await ops.get("/api/content-credentials")).json().settings.request).toMatchObject({
      state: "ready",
      pem: "-----BEGIN CERTIFICATE REQUEST-----",
    });
    await sql`update platform_content_credentials_settings set csr_pem = null, csr_error = 'the key service answered 403'`;
    expect((await ops.get("/api/content-credentials")).json().settings.request).toMatchObject({
      state: "failed",
      error: "the key service answered 403",
    });

    // No test chain in production.
    await admin.put("/api/content-credentials", { ...base, mode: "production", okms: { ...OKMS, clientCert: SIGNER } });
    expect((await admin.post("/api/content-credentials/test-chain", {})).statusCode).toBe(400);
  }, 90_000);
});

describe("the portal's self-test, in the console", () => {
  it("is asked for in the row by admins, shown with its files, and the files are handed out", async () => {
    const admin = await member(["admin"]);
    const ops = await member(["operations"]);
    const support = await member(["support"]);
    await sql`delete from platform_content_credentials_samples`;
    // Nothing saved yet: nothing to test with.
    expect((await admin.post("/api/content-credentials/self-test", {})).statusCode).toBe(400);
    await admin.put("/api/content-credentials", { mode: "test", keySource: "server", tsaUrl: null, compress: true });
    expect((await ops.get("/api/content-credentials")).json().settings.selfTest).toEqual({
      state: "never",
      error: null,
      files: [],
    });
    expect((await ops.post("/api/content-credentials/self-test", {})).statusCode).toBe(403);
    expect((await admin.post("/api/content-credentials/self-test", {})).json().settings.selfTest.state).toBe("pending");

    // The portal answers: two files, one signed, one that could not be made.
    await sql`
      insert into platform_content_credentials_samples (format, media_type, data, bytes, outcome, state, signer, says_ai, time_stamped, version, error) values
        ('png', 'image/png', ${Buffer.from("not really a picture")}, 20, 'ours', 'unrecognised', 'Example Academy test signer', true, false, '1.0.0+dev', null),
        ('mp4', 'video/mp4', null, 0, null, null, null, null, null, null, 'ffmpeg isn''t here to make the test file')`;
    await sql`update platform_content_credentials_settings set samples_made_at = now()`;
    const seen = (await ops.get("/api/content-credentials")).json().settings.selfTest;
    expect(seen.state).toBe("done");
    expect(seen.files).toHaveLength(2);
    expect(seen.files[0]).toMatchObject({
      format: "png",
      hasFile: true,
      bytes: 20,
      outcome: "ours",
      state: "unrecognised",
      saysAi: true,
      timeStamped: false,
      version: "1.0.0+dev",
    });
    expect(seen.files[1]).toMatchObject({ format: "mp4", hasFile: false, error: expect.stringContaining("ffmpeg") });
    expect(JSON.stringify(seen)).not.toContain("not really a picture");

    const file = await ops.get("/api/content-credentials/self-test/png");
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toBe("image/png");
    expect(file.headers["content-disposition"]).toBe('attachment; filename="content-credentials-self-test-png.png"');
    expect(file.rawPayload.toString()).toBe("not really a picture");
    expect((await ops.get("/api/content-credentials/self-test/mp4")).statusCode).toBe(404);
    expect((await ops.get("/api/content-credentials/self-test/exe")).statusCode).toBe(404);
    expect((await support.get("/api/content-credentials/self-test/png")).statusCode).toBe(403);

    await sql`update platform_content_credentials_settings set samples_error = 'the database refused the files'`;
    expect((await ops.get("/api/content-credentials")).json().settings.selfTest).toMatchObject({
      state: "failed",
      error: "the database refused the files",
    });
    await sql`delete from platform_content_credentials_samples`;
  }, 90_000);
});

describe("what AI media came with", () => {
  it("says so while the portal keeps no log yet, then sums the lines up for the operations team", async () => {
    const ops = await member(["operations"]);
    const support = await member(["support"]);
    await sql`drop table if exists content_credentials_log`;
    expect((await ops.get("/api/content-credentials/log")).json()).toEqual({
      available: false,
      lastSigned: null,
      refused24h: 0,
      groups: [],
      recent: [],
    });

    // The table as the portal's migration 0362 makes it (the console's copy of the core schema is older).
    await sql`
      create table content_credentials_log (
        id bigint generated always as identity primary key, at timestamptz not null default now(), kind text not null, generator text not null,
        media_type text, bytes bigint not null, came_state text, came_signer text, came_ai boolean, outcome text not null, reason text, mode text not null, key_source text not null)`;
    // The console reads with its core role, whatever it is called here.
    await sql.unsafe(`grant select on content_credentials_log to "${new URL(config.coreDatabaseUrl).username}"`);
    await sql`
      insert into content_credentials_log (kind, generator, media_type, bytes, came_state, came_signer, came_ai, outcome, reason, mode, key_source) values
        ('slide', 'OpenAI GPT Image', 'image/png', 1500000, 'trusted', 'OpenAI Media Service', true, 'provider', null, 'test', 'file'),
        ('slide', 'OpenAI GPT Image', 'image/png', 1400000, 'trusted', 'OpenAI Media Service', true, 'provider', null, 'test', 'file'),
        ('lessonAudio', 'OpenAI gpt-4o-mini-tts (coral)', 'audio/mpeg', 20000, 'none', null, false, 'ours', null, 'test', 'file'),
        ('avatarVideo', 'HeyGen', 'video/mp4', 9000000, 'none', null, false, 'refused', 'the KMS answered 503', 'production', 'okms')`;
    try {
      const body = (await ops.get("/api/content-credentials/log")).json() as {
        available: boolean;
        lastSigned: string | null;
        refused24h: number;
        groups: Record<string, unknown>[];
        recent: Record<string, unknown>[];
      };
      expect(body.available).toBe(true);
      expect(body.refused24h).toBe(1);
      expect(Date.now() - new Date(body.lastSigned!).getTime()).toBeLessThan(60_000);
      expect(body.groups).toHaveLength(3);
      expect(body.groups.find((g) => g.generator === "OpenAI GPT Image")).toMatchObject({
        kind: "slide",
        cameState: "trusted",
        cameSigner: "OpenAI Media Service",
        cameAi: true,
        outcome: "provider",
        files: 2,
      });
      expect(body.groups.find((g) => g.generator === "HeyGen")).toMatchObject({
        outcome: "refused",
        reason: "the KMS answered 503",
      });
      expect(body.recent).toHaveLength(4);
      expect(body.recent[0]).toMatchObject({
        generator: "HeyGen",
        bytes: 9000000,
        mode: "production",
        keySource: "okms",
      });
      expect((await support.get("/api/content-credentials/log")).statusCode).toBe(403);
    } finally {
      await sql`drop table content_credentials_log`;
    }
  });
});
