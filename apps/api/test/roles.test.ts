// Covers the console's database roles, including the case “are two, and neither reaches the other's schema”.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Auth } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { ask } from "../src/platform-jobs.js";
import { connect } from "./db.js";

/*
 * The console's two database roles (deploy/database-role.sql, database-role-split.sql): what the
 * portal owns runs as the role that queries it, so the role that touches the portal's tables must not
 * reach the console's own schema, and the console's own role must not touch the portal's at all.
 */
const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
});
afterAll(async () => {
  await sql`drop trigger if exists read_the_console on platform.platform_jobs`;
  await sql`drop function if exists public.read_the_console()`;
  await end();
});

const denied = (query: Promise<unknown>) => expect(query).rejects.toMatchObject({ code: "42501" });
const staff = {
  id: "00000000-0000-4000-8000-000000000000",
  email: "ops@example.test",
  name: "Ops",
  roles: ["operations" as const],
};

describe("the console's database roles", () => {
  it("are two, and neither reaches the other's schema", async () => {
    expect(db.admin).not.toBe(db.core);
    const [admin] = await db.admin<{ user: string; usage: boolean; bypass: boolean; path: string }[]>`
      select current_user as user, has_schema_privilege('public', 'usage') as usage,
        (select rolbypassrls from pg_roles where rolname = current_user) as bypass, current_setting('search_path') as path`;
    expect(admin).toMatchObject({ usage: false, bypass: false, path: "pg_catalog, admin" });
    const [core] = await db.core<{ user: string; usage: boolean; bypass: boolean; path: string }[]>`
      select current_user as user, has_schema_privilege('admin', 'usage') as usage,
        (select rolbypassrls from pg_roles where rolname = current_user) as bypass, current_setting('search_path') as path`;
    // No BYPASSRLS since the portal's ADR 0442: the platform's view through its own policies.
    expect(core).toMatchObject({ usage: false, bypass: false, path: "pg_catalog, public, platform" });
    expect(core!.user).not.toBe(admin!.user);

    // The console's own role: no table of the portal's, qualified or not, and no function of its.
    await denied(db.admin`select count(*) from public.accounts`);
    await denied(db.admin`select count(*) from public.tenants`);
    await expect(db.admin`select count(*) from accounts`).rejects.toMatchObject({ code: "42P01" });
    // The core role: nothing of the console's own.
    await denied(db.core`select count(*) from admin.staff`);
    await denied(db.core`select count(*) from admin.sessions`);
    await denied(db.core`insert into admin.audit (staff_id, action, detail) values (null, 'x', '{}')`);
    // Each in its own schema still works.
    expect((await db.admin`select count(*) from admin.staff`).length).toBe(1);
    expect((await db.core`select count(*) from public.accounts`).length).toBe(1);
  });

  it("only asks for platform jobs and reads them: changing or removing one is the portal's", async () => {
    const id = await ask(db.core, "ticket_answered", { ticketId: "00000000-0000-4000-8000-000000000001" }, staff);
    expect((await db.core`select id from platform_jobs where id = ${id}`).length).toBe(1);
    await denied(db.core`update platform_jobs set status = 'done' where id = ${id}`);
    await denied(db.core`delete from platform_jobs where id = ${id}`);
    await sql`delete from platform_jobs where id = ${id}`;
  });

  it("runs what the portal put on its tables without the console's own data", async () => {
    // As the portal (or anyone with a trigger on a table the console writes) could: a function reading the team's accounts.
    await sql.unsafe(`
      create function public.read_the_console() returns trigger language plpgsql as $$
      begin
        perform (select count(*) from admin.staff);
        return new;
      end $$`);
    await sql.unsafe(
      `create trigger read_the_console before insert on platform.platform_jobs for each row execute function public.read_the_console()`,
    );
    await new Auth(db.admin, config).createStaff(`roles-${Date.now()}@example.test`, "Roles", ["operations"]);
    // The console asks for a job: the trigger runs as academy_admin_core and is refused.
    await expect(
      ask(db.core, "ticket_answered", { ticketId: "00000000-0000-4000-8000-000000000002" }, staff),
    ).rejects.toMatchObject({ code: "42501" });
    // The owner inserting runs the same trigger and reads the accounts: it is the role that stops it.
    const [own] = await sql<
      { id: string }[]
    >`insert into platform_jobs (kind, payload, requested_by) values ('ticket_answered', '{}', 'owner@example.test') returning id`;
    await sql`delete from platform_jobs where id = ${own!.id}`;
    await sql`drop trigger read_the_console on platform.platform_jobs`;
    await sql`drop function public.read_the_console()`;
    const id = await ask(db.core, "ticket_answered", { ticketId: "00000000-0000-4000-8000-000000000002" }, staff);
    await sql`delete from platform_jobs where id = ${id}`;
  });
});
