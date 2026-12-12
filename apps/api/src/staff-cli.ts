// The command line for team accounts: add, count, and the portal's platform team.
import "./pq-tls-start.js";
import { Auth, ROLES, type Role } from "./auth.js";
import { loadConfig } from "./config.js";
import { createDb, endDb } from "./db.js";

/**
 * Team accounts from the command line (the deploy makes the first ones):
 *   staff-cli add <email> <name> [role,role]   prints the start password once
 *   staff-cli count                            how many accounts there are
 *   staff-cli portal-team                      the portal's platform team, one "email|name|roles" line each
 * portal-team reads the portal's tables with the console's core role (CORE_DATABASE_URL), never as the
 * database's superuser: whatever the portal put on its tables then runs without the superuser's rights.
 */
const [cmd, email, name, roles] = process.argv.slice(2);
const config = loadConfig();
const db = createDb(config, { max: 1 });
try {
  if (cmd === "count") {
    const [row] = await db.admin<{ n: number }[]>`select count(*)::int as n from admin.staff`;
    console.log(row!.n);
  } else if (cmd === "add" && email && name) {
    const list = (roles ?? "admin")
      .split(",")
      .map((r) => r.trim())
      .filter(Boolean) as Role[];
    const wrong = list.filter((r) => !(ROLES as readonly string[]).includes(r));
    if (wrong.length) throw new Error(`unknown roles: ${wrong.join(", ")}`);
    const { startPassword } = await new Auth(db.admin, config).createStaff(email, name, list);
    console.log(`START_PASSWORD=${startPassword}`);
  } else if (cmd === "portal-team") {
    // Gone with the portal's ADR 0450 (migration 0492): nothing left to take over.
    const [there] = await db.core<
      { there: boolean }[]
    >`select to_regclass('public.platform_admins') is not null as there`;
    const rows = !there?.there
      ? []
      : await db.core<{ email: string; name: string; roles: string }[]>`
      select lower(a.email) as email, replace(coalesce(nullif(a.name, ''), a.email), '|', ' ') as name, array_to_string(p.roles, ',') as roles
      from platform_admins p join accounts a on a.id = p.account_id order by p.created_at`;
    for (const r of rows)
      console.log(`${r.email.replace(/[|\n]/g, " ")}|${r.name.replace(/\n/g, " ")}|${r.roles.replace(/[|\n]/g, " ")}`);
  } else {
    console.error("usage: staff-cli add <email> <name> [role,…] | count | portal-team");
    process.exitCode = 2;
  }
} finally {
  await endDb(db);
}
