/**
 * The security watch on the servers' own systems (ADR 0027) against a stand-in for OSV: a server's report is kept
 * once per report, only the packages with an update waiting are asked about, an advisory the update fixes is a
 * finding, one it doesn't fix is not, and a security update no advisory names is a finding of its own.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { migrate, type Db } from "../src/db.js";
import { hostFindings } from "../src/security-hosts.js";
import type { Fetcher } from "../src/security-places.js";
import { recordHostPackages, type HostPackages } from "../src/server-packages.js";
import { connect } from "./db.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
let db: Db;
let end: () => Promise<void>;

beforeAll(async () => {
  ({ db, end } = connect(config));
  await migrate(db.admin);
});
afterAll(async () => {
  await db.admin`delete from admin.host_packages`;
  await end();
});

const report = (reportedAt: string): HostPackages => ({
  packages: [
    { name: "base-files", version: "13.2" },
    { name: "openssl", version: "3.5.1-1" },
    { name: "zlib", version: "1:1.3.dfsg-3" },
    { name: "linux", version: "6.12.57-1" },
  ],
  components: [{ name: "docker", version: "27.3.1" }],
  updates: [
    {
      package: "libssl3t64",
      source: "openssl",
      installed: "3.5.1-1",
      candidate: "3.5.4-1~deb13u1",
      origin: "Debian-Security:13/stable-security",
      security: true,
    },
    {
      package: "zlib1g",
      source: "zlib",
      installed: "1:1.3.dfsg-3",
      candidate: "1:1.3.dfsg-3+deb13u1",
      origin: "Debian-Security:13/stable-security",
      security: true,
    },
  ],
  rebootRequired: false,
  reportedAt,
});

/** OSV's query as the watch reads it: openssl has one advisory the update fixes and one it doesn't; zlib none. */
const osv =
  (asked: string[]): Fetcher =>
  async (url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      package?: { name: string; ecosystem: string };
      version?: string;
    };
    asked.push(`${body.package?.ecosystem} ${body.package?.name} ${body.version}`);
    const affected = (fixed: string) => [
      {
        package: { ecosystem: "Debian:13", name: "openssl" },
        ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }, { fixed }] }],
      },
    ];
    const vulns =
      body.package?.name === "openssl"
        ? [
            {
              id: "DEBIAN-CVE-2026-1001",
              aliases: ["CVE-2026-1001"],
              affected: affected("3.5.4-1~deb13u1"),
              database_specific: { severity: "HIGH" },
            },
            { id: "DEBIAN-CVE-2026-1002", affected: affected("3.5.6-1") },
          ]
        : [];
    return url.endsWith("/v1/query")
      ? new Response(JSON.stringify({ vulns }), { status: 200 })
      : new Response("no", { status: 404 });
  };

describe("the watch on the servers' own systems (ADR 0027)", () => {
  it("keeps a report once and finds what the waiting updates fix", async () => {
    await db.admin`delete from admin.host_packages`;
    const target = { address: "10.99.0.20", roles: ["db"] };
    await recordHostPackages(db, target, "db-test", report("2026-12-10T10:00:00.000Z"));
    const [first] = await db.admin<
      { recordedAt: Date }[]
    >`select recorded_at from admin.host_packages where address = '10.99.0.20'`;
    await recordHostPackages(db, target, "db-test", report("2026-12-10T10:00:00.000Z"));
    const [again] = await db.admin<
      { recordedAt: Date }[]
    >`select recorded_at from admin.host_packages where address = '10.99.0.20'`;
    expect(again!.recordedAt.getTime()).toBe(first!.recordedAt.getTime());

    const asked: string[] = [];
    const { list, packages, advisories } = await hostFindings(db, osv(asked));
    expect(asked.sort()).toEqual(["Debian:13 openssl 3.5.1-1", "Debian:13 zlib 1:1.3.dfsg-3"]);
    expect(packages).toBe(2);
    expect(advisories).toBe(1);
    expect(list.map((f) => [f.place.place, f.package, f.advisory, f.severity, f.fixed])).toEqual([
      ["db-test (10.99.0.20) · system", "openssl", "DEBIAN-CVE-2026-1001", "high", ["3.5.4-1~deb13u1"]],
      [
        "db-test (10.99.0.20) · system",
        "zlib",
        "Debian security update 1:1.3.dfsg-3+deb13u1",
        "unknown",
        ["1:1.3.dfsg-3+deb13u1"],
      ],
    ]);
    expect(list[0]!.key).toBe("server|10.99.0.20|system|Debian:13|openssl|3.5.1-1|DEBIAN-CVE-2026-1001");
  });
});
