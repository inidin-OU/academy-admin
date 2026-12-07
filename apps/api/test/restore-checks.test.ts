// Exercises “restore checks (the portal's ADR 0380)” with in-process HTTP requests.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { evidenceId, protocolOf } from "../src/restore-checks.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

/**
 * The portal's restore checks on the Server page (its ADR 0380): listed newest first with an
 * evidence ID per year, each with a protocol to download that holds counts and yes/no only. The
 * check is switched on and its backup system picked here (its ADR 0390), off by default.
 */
const config = { ...loadConfig(), logLevel: "silent" as const };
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
  await sql`delete from restore_checks`;
  await sql`delete from platform_settings where key = 'restoreCheck'`;
});
afterAll(async () => {
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `rc${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Checker ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
  };
}

const CHECKS = [
  { key: "dump", ok: true, detail: "2.1G" },
  { key: "files", ok: false, detail: "4 of 5 sample files identical" },
  { key: "cleanup", ok: true, detail: "the copy brought back is deleted" },
  // What the server wrote is any value: a number, nothing, a line break.
  { key: "tables", ok: true, detail: 412 },
  { key: "sizes", ok: true },
  { key: "notes", ok: true, detail: "two\nlines | here" },
];

describe("restore checks (the portal's ADR 0380)", () => {
  it("are listed newest first with an evidence ID per year, and each protocol downloads", async () => {
    await sql`insert into restore_checks (trigger, status, started_at, finished_at, backup_taken_at, checks, portal_commit) values
      ('timer', 'passed', '2026-12-03T03:40:00Z', '2026-12-03T03:52:00Z', '2026-12-03T01:00:00Z', ${sql.json([{ key: "dump", ok: true, detail: "2G" }] as never)}, ${"a".repeat(40)}),
      ('manual', 'failed', '2026-12-10T09:00:00Z', '2026-12-10T09:05:00Z', null, ${sql.json(CHECKS as never)}, null),
      ('timer', 'passed', '2027-01-03T03:40:00Z', '2027-01-03T03:50:00Z', null, '[]', null)`;
    const ops = await member(["operations"]);
    const res = await ops.get("/api/restore-checks");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.available).toBe(true);
    expect(body.checks.map((c: { evidence: string; status: string }) => [c.evidence, c.status])).toEqual([
      ["REST-2027-001", "passed"],
      ["REST-2026-002", "failed"],
      ["REST-2026-001", "passed"],
    ]);

    const failed = body.checks[1];
    const file = await ops.get(`/api/restore-checks/${failed.id}/protocol`);
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toContain("text/markdown");
    expect(file.headers["content-disposition"]).toBe('attachment; filename="restore-check-REST-2026-002.md"');
    expect(file.body).toContain("# Restore check REST-2026-002");
    expect(file.body).toContain("| Result | Failed |");
    expect(file.body).toContain(
      "| Run by | an administrator on the server (academy-restore-check) (deploy/restore-check.sh) |",
    );
    expect(file.body).toContain("| Sample files byte for byte the same | FAILED | 4 of 5 sample files identical |");
    expect(file.body).toContain("| Test copy deleted | yes |");
    expect(file.body).toContain("| 412 |");
    expect(file.body).toContain("| two lines / here |");
    const [audit] = await db.admin<
      { detail: { evidence: string } }[]
    >`select detail from admin.audit where action = 'restore_check_protocol' order by id desc limit 1`;
    expect(audit!.detail.evidence).toBe("REST-2026-002");
    expect((await ops.get("/api/restore-checks/00000000-0000-4000-8000-000000000000/protocol")).statusCode).toBe(404);
  });

  it("keep the evidence ID the portal gave them: a deleted row or a check started in the same instant changes no other's", async () => {
    await sql`delete from restore_checks`;
    const add = async (startedAt: string) =>
      (
        await sql<
          { id: string }[]
        >`insert into restore_checks (trigger, started_at) values ('manual', ${startedAt}) returning id`
      )[0]!.id;
    // Two in the same instant, the second with the smaller id: row_number() over (started_at, id) swapped them on every view.
    const first = await add("2026-08-01T03:00:00Z");
    const twin = await add("2026-08-01T03:00:00Z");
    const later = await add("2026-09-01T03:00:00Z");
    const ops = await member(["operations"]);
    const ids = async () =>
      Object.fromEntries(
        ((await ops.get("/api/restore-checks")).json().checks as { id: string; evidence: string }[]).map((c) => [
          c.id,
          c.evidence,
        ]),
      );
    expect(await ids()).toEqual({ [first]: "REST-2026-001", [twin]: "REST-2026-002", [later]: "REST-2026-003" });
    await sql`delete from restore_checks where id = ${first}`;
    expect(await ids()).toEqual({ [twin]: "REST-2026-002", [later]: "REST-2026-003" });
    expect((await ops.get(`/api/restore-checks/${later}/protocol`)).headers["content-disposition"]).toBe(
      'attachment; filename="restore-check-REST-2026-003.md"',
    );
    expect(evidenceId(2026, 7)).toBe("REST-2026-007");
    expect(evidenceId(2026, 1234)).toBe("REST-2026-1234");
    await sql`delete from restore_checks`;
  });

  it("are off until switched on, and the operations team picks the backup system", async () => {
    const ops = await member(["operations"]);
    expect((await ops.get("/api/restore-checks")).json().setting).toEqual({
      enabled: false,
      system: null,
      since: null,
    });
    const on = await ops.put("/api/restore-checks/setting", { enabled: true, system: "restic" });
    expect(on.statusCode).toBe(200);
    const since = on.json().setting.since as string;
    expect(on.json().setting).toMatchObject({ enabled: true, system: "restic" });
    expect(Date.now() - Date.parse(since)).toBeLessThan(60_000);
    // Another system keeps the time it was switched on; off and on again starts anew.
    const other = await ops.put("/api/restore-checks/setting", { enabled: true, system: "borgmatic" });
    expect(other.json().setting).toEqual({ enabled: true, system: "borgmatic", since });
    const off = await ops.put("/api/restore-checks/setting", { enabled: false, system: "borgmatic" });
    expect(off.json().setting).toEqual({ enabled: false, system: "borgmatic", since: null });
    const [stored] = await sql<{ value: object }[]>`select value from platform_settings where key = 'restoreCheck'`;
    expect(stored!.value).toEqual({ enabled: false, system: "borgmatic" });
    const [audit] = await db.admin<
      { detail: object }[]
    >`select detail from admin.audit where action = 'restore_check_setting' order by id desc limit 1`;
    expect(audit!.detail).toEqual({ enabled: false, system: "borgmatic", was: "borgmatic" });
    // Only a system of the list: nothing else reaches the server.
    for (const body of [
      { enabled: true, system: "/bin/sh -c id" },
      { enabled: "yes", system: "borg" },
      { enabled: true },
    ]) {
      expect((await ops.put("/api/restore-checks/setting", body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    // A system the portal doesn't know counts as off, as the script takes it.
    await sql`update platform_settings set value = '{"enabled": true, "system": "tape"}' where key = 'restoreCheck'`;
    expect((await ops.get("/api/restore-checks")).json().setting).toEqual({
      enabled: false,
      system: null,
      since: null,
    });
    // Auditors read along, but don't switch.
    const auditor = await member(["auditor"]);
    expect((await auditor.get("/api/restore-checks")).statusCode).toBe(200);
    expect((await auditor.put("/api/restore-checks/setting", { enabled: true, system: "borg" })).statusCode).toBe(403);
  });

  it("are for the watching team only", async () => {
    expect((await app.inject({ method: "GET", url: "/api/restore-checks" })).statusCode).toBe(401);
  });

  it("put the backup's age and the check's length into the protocol, and nothing of the data", () => {
    const text = protocolOf({
      id: "x",
      trigger: "timer",
      status: "passed",
      startedAt: new Date("2026-12-03T03:40:00Z"),
      finishedAt: new Date("2026-12-03T03:52:30Z"),
      backupTakenAt: new Date("2026-12-03T00:40:00Z"),
      checks: [{ key: "files", ok: true, detail: "5 of 5 | sample files identical" }],
      portalCommit: null,
      ticketNumber: null,
      evidence: "REST-2026-001",
    });
    expect(text).toContain("| Finished | 2026-12-03T03:52:30Z (UTC), 13 min |");
    expect(text).toContain("| Possible data loss | up to 3 hours (the backup's age) |");
    const one = protocolOf({
      id: "y",
      trigger: "manual",
      status: "passed",
      startedAt: new Date("2026-12-03T03:40:00Z"),
      finishedAt: null,
      backupTakenAt: new Date("2026-12-03T02:40:00Z"),
      checks: [],
      portalCommit: null,
      ticketNumber: null,
      evidence: "REST-2026-002",
    });
    expect(one).toContain("| Possible data loss | up to 1 hour (the backup's age) |");
    expect(text).toContain("| Source | the newest backup of the backup service, taken 2026-12-03T00:40:00Z |");
    // A pipe in a detail can't break the table.
    expect(text).toContain("| 5 of 5 / sample files identical |");
  });
});
