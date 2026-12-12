// Covers the post-quantum overview (ADR 0035): the recorded handshakes, the hourly check against local TLS servers
// that offer only the hybrid or only a classic curve, the rows' rules, and the route with its 403 and the portal's view.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:tls";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { applyPqTlsDefaults, HYBRID_GROUP, recordHandshake, takeHandshakes } from "../src/pq-tls.js";
import { checkEndpoint, runChecks } from "../src/pq-overview-check.js";
import { checkTargets, isOwn, ownHosts } from "../src/pq-overview-register.js";
import { externalRows, incomingRows, internalRows, pairsOf, staticRows } from "../src/pq-overview-rows.js";
import { flushHandshakes } from "../src/pq-overview-store.js";
import { connect, regrant } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

const dir = mkdtempSync(join(tmpdir(), "console-pq-overview-"));
const made = spawnSync(
  "openssl",
  ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "1"].concat([
    "-subj",
    "/CN=localhost",
    "-keyout",
    "k.pem",
    "-out",
    "c.pem",
  ]),
  { cwd: dir, encoding: "utf8" },
);
const servers: ReturnType<typeof createServer>[] = [];

/** A TLS 1.3 server on loopback offering only these groups. */
async function server(groups: string): Promise<number> {
  const s = createServer({
    key: readFileSync(join(dir, "k.pem")),
    cert: readFileSync(join(dir, "c.pem")),
    ecdhCurve: groups,
    minVersion: "TLSv1.3",
  });
  s.on("secureConnection", (sock) => sock.end());
  s.on("tlsClientError", () => undefined);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return (s.address() as AddressInfo).port;
}

describe("the recorded handshakes", () => {
  it("counts per host and group, and takeHandshakes empties them", () => {
    takeHandshakes();
    const at = new Date("2026-12-11T10:00:00Z");
    recordHandshake("api.example.test", HYBRID_GROUP, at);
    recordHandshake("api.example.test", HYBRID_GROUP, new Date(at.getTime() + 1000));
    recordHandshake("login.example.test", "P-256", at);
    const taken = takeHandshakes();
    expect(taken).toHaveLength(2);
    expect(taken.find((h) => h.host === "api.example.test")).toMatchObject({ count: 2, firstSeen: at });
    expect(takeHandshakes()).toEqual([]);
  });

  it("keeps at most 500 keys, dropping the one seen longest ago", () => {
    for (let i = 0; i < 501; i++) recordHandshake(`h${i}.example.test`, HYBRID_GROUP);
    const taken = takeHandshakes();
    expect(taken).toHaveLength(500);
    expect(taken.some((h) => h.host === "h0.example.test")).toBe(false);
  });
});

describe.skipIf(made.status !== 0)("the hourly check against local TLS servers", () => {
  afterAll(() => servers.forEach((s) => s.close()));

  it("finds the hybrid, a classic-only peer's group, and no answer", async () => {
    applyPqTlsDefaults(() => undefined);
    takeHandshakes();
    const hybrid = await server(HYBRID_GROUP);
    const classic = await server("P-256");
    expect(await checkEndpoint({ host: "127.0.0.1", port: hybrid })).toEqual({
      pq: true,
      group: HYBRID_GROUP,
      error: null,
    });
    expect(await checkEndpoint({ host: "127.0.0.1", port: classic })).toEqual({
      pq: false,
      group: "P-256",
      error: null,
    });
    const closed = await checkEndpoint({ host: "127.0.0.1", port: 1 });
    expect(closed.pq).toBeNull();
    expect(closed.error).toBeTruthy();
    // A check's handshakes are no traffic of the console's: nothing recorded.
    expect(takeHandshakes().filter((h) => h.host === "127.0.0.1")).toEqual([]);
  });
});

const config = { ...loadConfig(), logLevel: "silent" as const };
const own = ownHosts({
  origin: "https://admin.academy.example.test",
  portalApiUrl: "https://api.academy.example.test",
  fleetExport: { listen: null, readyUrl: null, tls: "portal=academy.example.test site=www.example.org" },
});

describe("own or third party, and the targets", () => {
  it("takes private addresses, our host names and our domain as ours", () => {
    for (const h of ["10.0.0.5", "127.0.0.1", "fd00::1", "docs.academy.example.test", "www.example.org"])
      expect(isOwn(h, own), h).toBe(true);
    for (const h of ["api.stripe.com", "8.8.8.8", "example.test"]) expect(isOwn(h, own), h).toBe(false);
  });

  it("lists the edges, the update port and the third parties once each, never our own as a third party", () => {
    const targets = checkTargets(
      {
        ...config,
        origin: "https://admin.academy.example.test",
        fleetExport: {
          listen: null,
          readyUrl: null,
          tls: "portal=academy.example.test api=api.academy.example.test:8443",
        },
        hostProbes: { ...config.hostProbes, updateListen: "10.0.0.2:9101" },
      },
      ["api.stripe.com", "graph.microsoft.com", "lab.academy.example.test", "10.0.0.9"],
    );
    const by = (k: string) => targets.filter((t) => t.kind === k).map((t) => t.target);
    expect(by("edge")).toEqual(["academy.example.test:443", "api.academy.example.test:8443"]);
    expect(by("console")).toEqual(["admin.academy.example.test:443"]);
    expect(by("update_listener")).toEqual(["10.0.0.2:9101"]);
    expect(by("third_party")).toContain("api.stripe.com:443");
    expect(by("third_party")).toContain("login.microsoftonline.com:443");
    expect(by("third_party").filter((t) => t === "graph.microsoft.com:443")).toHaveLength(1);
    expect(by("third_party").some((t) => t.includes("academy.example.test") || t.startsWith("10."))).toBe(false);
  });
});

describe("the rows", () => {
  const at = new Date("2026-12-11T10:00:00Z");
  const hs = (component: string, host: string, tlsGroup: string) => ({
    component,
    host,
    tlsGroup,
    firstSeen: at,
    lastSeen: at,
    handshakes: 1,
  });
  const check = (target: string, kind: "edge" | "third_party", pq: boolean | null, tlsGroup: string | null) => ({
    target,
    kind,
    pq,
    tlsGroup,
    error: pq === null ? "ECONNREFUSED" : null,
    checkedAt: at,
  });

  it("warns on a classic group, from a handshake or from the check, and never calls it an error", () => {
    expect(internalRows(pairsOf([hs("api", "10.0.0.3", HYBRID_GROUP)]))[0]).toMatchObject({ status: "pq" });
    expect(
      internalRows(pairsOf([hs("api", "10.0.0.3", HYBRID_GROUP), hs("api", "10.0.0.3", "X25519")]))[0],
    ).toMatchObject({ status: "warning", reason: "used_classic", group: `X25519, ${HYBRID_GROUP}` });
    const external = externalRows(pairsOf([hs("api", "graph.microsoft.com", "P-256")]), [
      check("graph.microsoft.com:443", "third_party", false, "P-256"),
      check("api.stripe.com:443", "third_party", true, HYBRID_GROUP),
      check("down.example.test:443", "third_party", null, null),
    ]);
    const of = (peer: string) => external.find((r) => r.peer === peer);
    expect(of("graph.microsoft.com")).toMatchObject({ status: "warning", component: "api", group: "P-256" });
    expect(of("api.stripe.com")).toMatchObject({ status: "pq", component: null });
    expect(of("down.example.test")).toMatchObject({ status: "unknown", reason: "no_answer", detail: "ECONNREFUSED" });
  });

  it("notes the browsers' fallback on an edge, and words media, mail and SSH", () => {
    expect(incomingRows([check("academy.example.test:443", "edge", true, HYBRID_GROUP)])[0]).toMatchObject({
      section: "incoming",
      status: "pq",
      browsers: true,
    });
    const fixed = staticRows(
      [
        { kind: "livekit", name: "media-1" },
        { kind: "turn", name: "turn-1" },
      ],
      [
        { host: "web-1", sshKexMlkem: true, sampledAt: at },
        { host: "db-1", sshKexMlkem: false, sampledAt: at },
        { host: "lab-1", sshKexMlkem: null, sampledAt: at },
      ],
    );
    expect(fixed.map((r) => [r.peer, r.status, r.reason])).toEqual([
      ["media-1", "warning", "media_dtls"],
      ["turn-1", "unknown", "turn"],
      ["mail", "unknown", "mail"],
      ["web-1", "pq", "ssh_mlkem"],
      ["db-1", "warning", "ssh_classic"],
      ["lab-1", "unknown", "ssh_unknown"],
    ]);
  });
});

describe("the tables and the route", () => {
  let db: Db;
  let sql: Sql;
  let end: () => Promise<void>;
  let app: FastifyInstance;
  let n = 0;
  const host = `pq-${process.pid}-${Date.now()}.example.test`;
  // Whether this test laid the portal's view over the core schema (a core schema made from a newer portal has it).
  let laid = false;

  beforeAll(async () => {
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    app = await buildApp(config, db);
  });
  afterAll(async () => {
    await db.admin`delete from admin.tls_handshakes where host = ${host}`;
    await db.admin`delete from admin.tls_checks where target like '%.example.test:%' or error = 'skipped in the test'`;
    await sql`delete from tls_handshakes where host = '10.9.8.7'`.catch(() => undefined);
    if (laid) {
      await sql`drop view if exists ops_tls_handshakes`;
      await sql`drop table if exists tls_handshakes`;
    }
    await app.close();
    await end();
  });

  /** A signed-in team member with these roles. */
  async function member(roles: Role[]) {
    const email = `pq-${++n}-${Date.now()}@example.test`;
    const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
    const origin = config.origin;
    const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
    const login = (await post("/api/auth/login", { email, password: startPassword })).json();
    const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
    const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
    const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
    return () => app.inject({ method: "GET", url: "/api/server/post-quantum", headers: { cookie } });
  }

  it("adds handshakes up per component, host and group", async () => {
    const at = new Date();
    const record = { host, group: "P-256", count: 2, firstSeen: at, lastSeen: at };
    await flushHandshakes(db.admin, [record]);
    await flushHandshakes(db.admin, [{ ...record, count: 3 }]);
    const [row] = await db.admin<{ handshakes: string }[]>`
      select handshakes::text from admin.tls_handshakes where component = 'console' and host = ${host}`;
    expect(row?.handshakes).toBe("5");
  });

  it("stores each check's answer once per target", async () => {
    const answers = new Map([[`${host}:443`, { pq: false, group: "P-256", error: null }]]);
    const count = await runChecks(
      db,
      { ...config, fleetExport: { ...config.fleetExport, tls: undefined } },
      async (t) => answers.get(t.target) ?? { pq: null, group: null, error: "skipped in the test" },
    );
    expect(count).toBeGreaterThan(5);
    const [row] = await db.admin<{ pq: boolean; tlsGroup: string }[]>`
      select pq, tls_group from admin.tls_checks where target = ${`${host}:443`}`;
    expect(row).toEqual({ pq: false, tlsGroup: "P-256" });
  });

  it("answers the watching team, says portal_outdated without the portal's view, and reads it once there", async () => {
    expect((await (await member(["content"]))()).statusCode).toBe(403);
    const read = await member(["auditor"]);
    const [has] = await sql<{ ok: boolean }[]>`select to_regclass('ops_tls_handshakes') is not null as ok`;
    if (!has?.ok) {
      const before = (await read()).json();
      expect(before.portal).toBe("portal_outdated");
      const row = before.rows.find((r: { peer: string }) => r.peer === host);
      expect(row).toMatchObject({ section: "external", status: "warning", component: "console" });
      await sql.unsafe(await readFile(new URL("./portal-tls-handshakes-schema.sql", import.meta.url), "utf8"));
      await regrant(sql);
      laid = true;
    }
    await sql`insert into tls_handshakes (component, host, tls_group, first_seen, last_seen, handshakes)
      values ('relay', '10.9.8.7', ${HYBRID_GROUP}, now(), now(), 4)`;
    const after = (await read()).json();
    expect(after.portal).toBe("ok");
    expect(after.rows.find((r: { peer: string }) => r.peer === "10.9.8.7")).toMatchObject({
      section: "internal",
      component: "relay",
      status: "pq",
    });
    expect(after.summary.warning).toBeGreaterThan(0);
  });
});
