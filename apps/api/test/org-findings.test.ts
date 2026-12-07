/*
 * Findings of organisations' own lab images go to the portal (its ADR 0528): one platform job per organisation with
 * images of its own, with its open findings once per image version, an empty list where all went.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { handOrgFindings } from "../src/org-findings.js";
import { connect } from "./db.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
});
afterAll(async () => {
  await end();
});

async function orgImage(tenantId: string) {
  const key = `o-${randomUUID().slice(0, 8)}`;
  const [i] = await sql<{ id: string }[]>`
    insert into platform.lab_images (tenant_id, key, title) values (${tenantId}, ${key}, ${key}) returning id`;
  const [v] = await sql<{ id: string }[]>`
    insert into platform.lab_image_versions (image_id, number, recipe, recipe_hash, size_bytes)
    values (${i!.id}, 3, ${sql.json({ files: {}, smoke: null })}, ${"f".repeat(16)}, 1) returning id`;
  return { key, versionId: v!.id };
}

async function finding(versionId: string, nodeId: string, advisory: string, resolved = false) {
  await sql`
    insert into admin.security_findings (key, scope, node_id, version_id, place, ecosystem, package, version, advisory,
      aliases, severity, summary, fixed, first_seen_at, last_seen_at, resolved_at)
    values (${`lab|${nodeId}|${versionId}|${advisory}`}, 'lab', ${nodeId}, ${versionId}, 'node · image v3', 'Debian',
      'openssl', '3.5.1-1', ${advisory}, '{}', 'high', 'a flaw', '{3.5.1-2}', now(), now(), ${resolved ? sql`now()` : null})`;
}

const jobsOf = (tenantId: string) =>
  sql<{ payload: { tenantId: string; findings: { image: string; version: number; advisory: string }[] } }[]>`
    select payload from platform.platform_jobs where kind = 'lab_image_findings' and payload->>'tenantId' = ${tenantId}
    order by created_at desc`;

describe("findings of organisations' own images", () => {
  it("hands each organisation its open findings once per image version, and an empty list where all went", async () => {
    const withFinding = randomUUID();
    const clean = randomUUID();
    const a = await orgImage(withFinding);
    await orgImage(clean);
    // The same advisory on two nodes: once for the portal. A resolved one: not at all.
    await finding(a.versionId, randomUUID(), "DSA-1");
    await finding(a.versionId, randomUUID(), "DSA-1");
    await finding(a.versionId, randomUUID(), "DSA-2", true);
    expect(await handOrgFindings(db)).toBeGreaterThanOrEqual(2);
    const [mine] = await jobsOf(withFinding);
    expect(mine!.payload.findings).toEqual([
      expect.objectContaining({ image: a.key, version: 3, advisory: "DSA-1", installed: "3.5.1-1", severity: "high" }),
    ]);
    const [theirs] = await jobsOf(clean);
    expect(theirs!.payload.findings).toEqual([]);
  });
});
