// Covers Server → Updates (ADR 0029): who reads and sends, and that only a confirmed person's order goes out.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

/*
 * Orders are only made here: a preview by an administrator, anything that changes a server only within ten minutes
 * of a second step, an upgrade only from a finished preview of that server, and on the database server no restart
 * outside the maintenance window's lock.
 */
const config = { ...loadConfig(), logLevel: "silent" as const };
let db: Db;
// The owner's connection: the console's own may read the portal's lab_nodes, not write them.
let sql: Sql;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
let n = 0;
// Addresses of this run only, so runs side by side don't share a server.
const net = `10.${200 + (process.pid % 50)}.${Math.floor(Math.random() * 250)}`;
const WEB = `${net}.10`;
const DB_SERVER = `${net}.11`;
const LAB = `${net}.12`;
const UPDATE = {
  package: "openssl",
  source: "openssl",
  installed: "3.0.1-1",
  candidate: "3.0.2-1",
  origin: "Debian-Security",
  security: true,
};

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  for (const [address, roles] of [
    [WEB, ["web"]],
    [DB_SERVER, ["db"]],
    [LAB, ["lab"]],
  ] as const)
    await db.admin`insert into admin.host_packages (address, host, roles, packages, components, updates, reported_at)
      values (${address}, ${`host-${address}`}, ${roles as unknown as string[]}, '[]', '[]', ${db.admin.json([UPDATE])}, now())`;
  await sql`insert into lab_nodes (name, token_hash, address, status, capacity)
    values (${`u6-${LAB.replaceAll(".", "-")}`}, ${`u6-${LAB}-${Date.now()}`}, ${LAB}, 'active', ${sql.json({ sessions: 2 })})`;
});
afterAll(async () => {
  await db.admin`delete from admin.host_update_orders where address in (${WEB}, ${DB_SERVER}, ${LAB})`;
  await db.admin`delete from admin.host_packages where address in (${WEB}, ${DB_SERVER}, ${LAB})`;
  await sql`delete from lab_nodes where address = ${LAB}`;
  await app.close();
  await end();
});

/** A team member signed in with their second step; `stale` makes that step older than ten minutes. */
async function member(roles: Role[]) {
  const email = `u4-${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    send: (payload: object) =>
      app.inject({ method: "POST", url: "/api/server/updates/orders", payload, headers: { cookie, origin } }),
    stale: () =>
      db.admin`update admin.sessions set second_step_at = now() - interval '1 hour' where staff_id = (select id from admin.staff where email = ${email})`,
  };
}

const orders = (address: string) =>
  db.admin<{ id: string; action: string; state: string; packages: string[]; expect: string[] }[]>`
    select id, action, state, packages, expect from admin.host_update_orders where address = ${address} order by created_at`;
/** The helper answered: the order is done, with these changes. */
const finish = (id: string, changes: object[] = []) =>
  db.admin`update admin.host_update_orders set state = 'done', changes = ${db.admin.json(changes as never)}, finished_at = now() where id = ${id}`;

describe("Server → Updates", () => {
  it("shows the watching team each server; only administrators send", async () => {
    const support = await member(["support"]);
    const list = await support.get("/api/server/updates");
    expect(list.statusCode).toBe(200);
    const web = list.json().servers.find((s: { address: string }) => s.address === WEB);
    expect(web).toMatchObject({ listening: false, updates: [UPDATE], orders: [] });
    expect((await support.send({ action: "simulate", address: WEB, packages: ["openssl=3.0.2-1"] })).statusCode).toBe(
      403,
    );
    expect(await orders(WEB)).toEqual([]);
  });

  it("sends a preview without a new second step, but nothing that changes a server", async () => {
    const admin = await member(["admin"]);
    await admin.stale();
    for (const body of [
      { action: "restart", address: WEB, units: ["nginx.service"] },
      { action: "reboot", address: WEB },
      { action: "upgrade", address: WEB, preview: "00000000-0000-4000-8000-000000000000" },
    ]) {
      const res = await admin.send(body);
      expect(res.statusCode).toBe(403);
      expect(res.json().error).toBe("fresh_step_required");
    }
    expect(await orders(WEB)).toEqual([]);
    const preview = await admin.send({ action: "simulate", address: WEB, packages: ["openssl=3.0.2-1"] });
    expect(preview.statusCode).toBe(201);
    // One order at a time per server.
    const second = await admin.send({ action: "simulate", address: WEB, packages: ["openssl=3.0.2-1"] });
    expect(second.statusCode).toBe(409);
    await finish(preview.json().order.id);
  });

  it("installs only what a finished preview of that server showed", async () => {
    const admin = await member(["admin"]);
    const unknown = await admin.send({
      action: "upgrade",
      address: WEB,
      preview: "00000000-0000-4000-8000-000000000000",
    });
    expect(unknown.json().error).toBe("update_no_preview");
    const preview = (await admin.send({ action: "simulate", address: WEB, packages: ["openssl=3.0.2-1"] })).json()
      .order;
    expect((await admin.send({ action: "upgrade", address: WEB, preview: preview.id })).json().error).toBe(
      "update_no_preview",
    );
    await finish(preview.id, [
      { name: "openssl", installed: "3.0.1-1", new: "3.0.2-1", origin: "Debian-Security" },
      { name: "libssl3", installed: "3.0.1-1", new: "3.0.2-1", origin: "Debian-Security" },
    ]);
    // Not another server's preview.
    expect((await admin.send({ action: "upgrade", address: DB_SERVER, preview: preview.id })).json().error).toBe(
      "update_no_preview",
    );
    const upgrade = await admin.send({ action: "upgrade", address: WEB, preview: preview.id });
    expect(upgrade.statusCode).toBe(201);
    expect(upgrade.json().order).toMatchObject({
      action: "upgrade",
      packages: ["openssl=3.0.2-1"],
      expect: ["openssl=3.0.2-1", "libssl3=3.0.2-1"],
    });
    const [audit] = await db.admin<{ detail: { order: string } }[]>`
      select detail from admin.audit where action = 'host_update_order' and detail->>'order' = ${upgrade.json().order.id}`;
    expect(audit).toBeDefined();
    await finish(upgrade.json().order.id);
    // A preview too old is refused.
    await db.admin`update admin.host_update_orders set finished_at = now() - interval '31 minutes' where id = ${preview.id}`;
    expect((await admin.send({ action: "upgrade", address: WEB, preview: preview.id })).json().error).toBe(
      "update_preview_old",
    );
  });

  it("restarts on the database server only while the maintenance window is locked", async () => {
    const admin = await member(["admin"]);
    for (const body of [{ action: "reboot" }, { action: "restart", units: ["postgresql@17-main.service"] }]) {
      const res = await admin.send({ address: DB_SERVER, ...body });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toBe("update_needs_maintenance");
    }
    // A preview there is fine.
    expect(
      (await admin.send({ action: "simulate", address: DB_SERVER, packages: ["openssl=3.0.2-1"] })).statusCode,
    ).toBe(201);
  });

  it("ends a lab node's sessions only once it is drained (U6)", async () => {
    const admin = await member(["admin"]);
    const node = (await admin.get("/api/server/updates"))
      .json()
      .servers.find((x: { address: string }) => x.address === LAB);
    expect(node.labNode).toMatchObject({ status: "active", sessions: 2 });
    const reboot = await admin.send({ address: LAB, action: "reboot" });
    expect(reboot.json().error).toBe("update_drain_first");
    // A service that isn't docker's restarts as anywhere.
    const nginx = await admin.send({ address: LAB, action: "restart", units: ["nginx.service"] });
    expect(nginx.statusCode).toBe(201);
    await finish(nginx.json().order.id);
    // An upgrade of docker's packages from a preview waits too.
    const preview = (await admin.send({ action: "simulate", address: LAB, packages: ["containerd.io=1.7.2-1"] })).json()
      .order;
    await finish(preview.id, [{ name: "containerd.io", installed: "1.7.1-1", new: "1.7.2-1", origin: "Docker" }]);
    expect((await admin.send({ address: LAB, action: "upgrade", preview: preview.id })).json().error).toBe(
      "update_drain_first",
    );
    await sql`update lab_nodes set status = 'draining' where address = ${LAB}`;
    expect((await admin.send({ address: LAB, action: "restart", units: ["docker.service"] })).json().error).toBe(
      "update_sessions_running",
    );
    await sql`update lab_nodes set capacity = ${sql.json({ sessions: 0 })} where address = ${LAB}`;
    const upgrade = await admin.send({ address: LAB, action: "upgrade", preview: preview.id });
    expect(upgrade.statusCode).toBe(201);
  });
});
