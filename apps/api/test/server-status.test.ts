/** Every server as its own entry (ADR 0001), from what the console read of its host probe. */
import { describe, expect, it } from "vitest";
import { hostsOf, rolesOf, type Sample } from "../src/server-status.js";

const now = Date.parse("2026-11-23T12:00:00Z");
const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000);
const machine = {
  platform: "Linux 6.12",
  cpus: 4,
  load: [0.4, 0.4, 0.4] as [number, number, number],
  memory: { totalBytes: 8e9, freeBytes: 6e9 },
  uptimeSeconds: 86400,
};
const disks = [
  { path: "/", totalBytes: 1e11, freeBytes: 5e10 },
  { path: "/data", totalBytes: 5e11, freeBytes: 2e10 },
];
const probe = (address: string, data: Record<string, unknown>, minutesAgo = 1): Sample => ({
  address,
  sampledAt: at(minutesAgo),
  data: { source: "probe", address, reachable: true, ...machine, disks, ...data } as Sample["data"],
});

describe("the servers of the server status", () => {
  const hosts = hostsOf(
    [
      probe("10.20.30.20", {
        host: "db-1",
        roles: ["db"],
        services: [
          { name: "postgresql@17-main", state: "active" },
          { name: "redis-server", state: "failed" },
        ],
        redis: { reachable: true, tls: true, error: null },
      }),
      probe("10.20.30.10", {
        host: "portal-1",
        roles: ["portal"],
        services: [
          { name: "Academy-api", state: "active" },
          { name: "academy-admin-api", state: "active" },
          { name: "Academy", state: "active" },
        ],
        releases: [{ repo: "portal", commit: "abc1234" }],
      }),
      probe("10.20.30.30", {
        host: "lab-1",
        roles: ["lab"],
        labNode: "lab-a",
        reachable: false,
        error: "the server can't be reached",
        errorKind: "unreachable",
        unreachableSince: at(20).toISOString(),
        lastOkAt: at(21).toISOString(),
      }),
      probe("10.20.30.31", { host: "lab-2", roles: ["lab"] }, 30),
      probe("10.20.30.32", { roles: ["lab"], reachable: false }),
    ],
    now,
  );

  it("shows every server once, by role", () => {
    expect(hosts.map((h) => [h.host, h.address])).toEqual([
      ["portal-1", "10.20.30.10"],
      ["db-1", "10.20.30.20"],
      ["10.20.30.32", "10.20.30.32"],
      ["lab-1", "10.20.30.30"],
      ["lab-2", "10.20.30.31"],
    ]);
    const portal = hosts.find((h) => h.host === "portal-1")!;
    expect(portal.disks.map((d) => d.path)).toEqual(["/", "/data"]);
    expect(portal.roles).toEqual(["portal", "admin", "web"]);
    expect(portal.releases).toEqual([{ repo: "portal", commit: "abc1234" }]);
    expect(portal.level).toBe("critical"); // /data is 96 % full
  });

  it("marks a failed unit, a silent server and a stale sample", () => {
    const db = hosts.find((h) => h.host === "db-1")!;
    expect(db.failedServices).toEqual(["redis-server"]);
    expect(db.level).toBe("critical");
    const lab = hosts.find((h) => h.host === "lab-1")!;
    expect(lab).toMatchObject({
      reachable: false,
      level: "critical",
      labNode: "lab-a",
      errorKind: "unreachable",
      checks: [],
    });
    expect(hosts.find((h) => h.host === "lab-2")!.level).toBe("stale");
  });

  it("shows the data folders, and warns about one not on the data disk or a data disk running full", () => {
    const folders = [{ folder: "/var/lib/academy", bytes: 1e9, onDataDir: true }];
    const one = (data: Record<string, unknown>) =>
      hostsOf([probe("10.20.30.40", { host: "x", roles: ["portal"], disks: disks.slice(0, 1), ...data })], now)[0]!;
    expect(one({ dataDirs: [{ path: "/data", sizeBytes: 1e12, freeBytes: 9e11 }], dataFolders: folders }).level).toBe(
      "ok",
    );
    expect(one({ dataFolders: [...folders, { folder: "/var/lib/docker", bytes: 1, onDataDir: false }] }).level).toBe(
      "warning",
    );
    const full = one({ dataDirs: [{ path: "/data", sizeBytes: 1e12, freeBytes: 5e10 }], dataFolders: folders });
    expect(full.level).toBe("critical");
    expect(full.dataDirs[0]).toMatchObject({ path: "/data", level: "critical" });
  });

  it("is critical while Redis doesn't answer over TLS", () => {
    expect(
      hostsOf(
        [
          probe("10.20.30.20", {
            host: "db-1",
            roles: ["db"],
            disks: disks.slice(0, 1),
            redis: { reachable: false, tls: false, error: "ECONNREFUSED" },
          }),
        ],
        now,
      )[0]!.level,
    ).toBe("critical");
  });

  it("takes the roles a server's running units show beside the ones it was given", () => {
    expect(
      rolesOf(
        ["db"],
        [
          { name: "livekit", state: "active" },
          { name: "academy-lab-agent", state: "failed" },
          { name: "postgresql@17-main", state: "active" },
        ],
      ),
    ).toEqual(["db", "live"]);
    expect(rolesOf(["other"], [])).toEqual(["other"]);
    // A TURN server of its own (the portal's ADR 0484) is a live server too.
    expect(rolesOf([], [{ name: "coturn", state: "active" }])).toEqual(["live"]);
  });
});
