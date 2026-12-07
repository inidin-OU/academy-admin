import type { Sql } from "./db.js";

/**
 * The organisations of this installation as the portal counts them (its organisationCount): without
 * the platform's own academy for people's courses (its ADR 0251).
 */
export async function organisationCount(sql: Sql): Promise<number> {
  const [r] = await sql<
    { n: number }[]
  >`select count(*)::int as n from tenants where id not in (select tenant_id from personal_academies)`;
  return r?.n ?? 0;
}
