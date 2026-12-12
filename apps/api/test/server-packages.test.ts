/**
 * The servers' own packages (ADR 0027) without a database: reading the probe's package facts, Debian's version
 * order, which updates the watch asks about and which advisories an update fixes, docker's and containerd's OSV
 * packages, and the database server no probe covers.
 */
import { describe, expect, it } from "vitest";
import { compareDebian } from "../src/debian-version.js";
import { fixedBy, wantedOf } from "../src/security-hosts.js";
import { targetOf, type Vuln } from "../src/security-osv.js";
import { packagesOf, updatesOf } from "../src/server-packages.js";
import { parseMetrics } from "../src/server-probes.js";
import { unwatchedDatabase } from "../src/server-status.js";

const FACTS = [
  'academy_host_package_info{name="openssl",version="3.5.1-1"} 1',
  'academy_host_package_info{name="base-files",version="13.2"} 1',
  'academy_host_package_info{name="bad name",version="1"} 1',
  'academy_host_update_info{package="libssl3t64",source="openssl",installed="3.5.1-1",candidate="3.5.4-1~deb13u1",origin="Debian-Security:13/stable-security",security="1"} 1',
  'academy_host_update_info{package="base-files",source="base-files",installed="13.2",candidate="13.3",origin="Debian:13.3/stable",security="0"} 1',
  'academy_host_update_info{package="evil",source="evil",installed="1",candidate="2\\"; drop",origin="x",security="1"} 1',
  "academy_host_reboot_required 1",
  'academy_host_component_info{name="docker",version="27.3.1"} 1',
  'academy_host_component_info{name="other",version="1.0"} 1',
  "academy_host_packages_timestamp_seconds 1796900000",
].join("\n");

describe("the probe's package facts", () => {
  it("takes well-formed packages, updates and components, security first", () => {
    const p = packagesOf(parseMetrics(FACTS))!;
    expect(p.packages).toEqual([
      { name: "base-files", version: "13.2" },
      { name: "openssl", version: "3.5.1-1" },
    ]);
    expect(p.updates.map((u) => [u.package, u.source, u.security])).toEqual([
      ["libssl3t64", "openssl", true],
      ["base-files", "base-files", false],
    ]);
    expect(p.components).toEqual([{ name: "docker", version: "27.3.1" }]);
    expect(p.rebootRequired).toBe(true);
    expect(p.reportedAt).toBe(new Date(1796900000 * 1000).toISOString());
    expect(updatesOf(p)).toMatchObject({ all: 2, security: 1, rebootRequired: true });
  });

  it("is null for a probe that writes no package facts", () => {
    expect(packagesOf(parseMetrics('academy_release_info{repo="portal",commit="abc1234"} 1'))).toBeNull();
  });
});

describe("Debian's version order", () => {
  it.each([
    ["1.0", "1.0", 0],
    ["1.0-1", "1.0-2", -1],
    ["3.5.4-1~deb13u1", "3.5.4-1", -1],
    ["3.5.4-1~deb13u1", "3.5.1-1", 1],
    ["1:1.0", "2.0", 1],
    ["1.0~rc1", "1.0", -1],
    ["1.0a", "1.0", 1],
    ["1.0+b1", "1.0", 1],
    ["17.6-0+deb13u1", "17.10-0+deb13u1", -1],
    ["2.36-9+deb12u10", "2.36-9+deb12u9", 1],
  ])("%s against %s", (a, b, sign) => {
    expect(Math.sign(compareDebian(a, b))).toBe(sign);
  });
});

describe("what the watch asks about a server", () => {
  const row = {
    packages: [
      { name: "base-files", version: "13.2" },
      { name: "openssl", version: "3.5.1-1" },
    ],
    updates: [
      {
        package: "libssl3t64",
        source: "openssl",
        installed: "3.5.1-1",
        candidate: "3.5.4-1~deb13u1",
        origin: "",
        security: true,
      },
      {
        package: "openssl",
        source: "openssl",
        installed: "3.5.1-1",
        candidate: "3.5.4-1~deb13u1",
        origin: "",
        security: false,
      },
      { package: "newdep", source: "newdep", installed: "", candidate: "2.0", origin: "", security: false },
    ],
  };

  it("asks once per source package with an update, in the server's release, never about new packages", () => {
    expect(wantedOf(row)).toEqual([
      {
        target: { ecosystem: "Debian:13", name: "openssl", version: "3.5.1-1" },
        candidate: "3.5.4-1~deb13u1",
        security: true,
      },
    ]);
  });

  it("keeps an advisory only when the update offered fixes it", () => {
    const t = { ecosystem: "Debian:13", name: "openssl", version: "3.5.1-1" };
    const advisory = (fixed: string): Vuln => ({
      id: `DEBIAN-CVE-${fixed}`,
      affected: [
        {
          package: { ecosystem: "Debian:13", name: "openssl" },
          ranges: [{ events: [{ introduced: "0" }, { fixed }] }],
        },
      ],
    });
    expect(fixedBy(advisory("3.5.4-1~deb13u1"), t, "3.5.4-1~deb13u1")).toBe(true);
    expect(fixedBy(advisory("3.5.2-1"), t, "3.5.4-1~deb13u1")).toBe(true);
    expect(fixedBy(advisory("3.5.5-1"), t, "3.5.4-1~deb13u1")).toBe(false);
    expect(fixedBy({ id: "DEBIAN-CVE-open", affected: [] }, t, "3.5.4-1~deb13u1")).toBe(false);
  });
});

describe("docker and containerd in OSV", () => {
  it("are their Go modules", () => {
    const c = (name: string, version: string) => targetOf({ kind: "component", ecosystem: name, name, version }, null);
    expect(c("docker", "27.3.1")).toEqual({
      ecosystem: "Go",
      name: "github.com/docker/docker",
      version: "27.3.1+incompatible",
    });
    expect(c("containerd", "1.7.22")).toEqual({
      ecosystem: "Go",
      name: "github.com/containerd/containerd",
      version: "1.7.22",
    });
    expect(c("containerd", "2.1.4")).toEqual({
      ecosystem: "Go",
      name: "github.com/containerd/containerd/v2",
      version: "2.1.4",
    });
    expect(c("runsc", "release-20251201.0")).toBeNull();
  });
});

describe("the database server no probe covers", () => {
  const url = (host: string) => `postgres://admin:secret@${host}:5432/academy`;
  it("is named when it is apart and no server with the role db or its address is read", () => {
    expect(unwatchedDatabase(url("10.20.30.20"), [{ address: "10.20.30.10", roles: ["portal", "admin"] }])).toBe(
      "10.20.30.20",
    );
    expect(unwatchedDatabase(url("10.20.30.20"), [{ address: "10.20.30.20", roles: [] }])).toBeNull();
    expect(unwatchedDatabase(url("db.internal"), [{ address: "10.20.30.20", roles: ["db"] }])).toBeNull();
    expect(unwatchedDatabase(url("localhost"), [])).toBeNull();
    expect(unwatchedDatabase(url("127.0.0.1"), [])).toBeNull();
  });
});
