// Covers the security watch's reading of advisories, including the case “scores CVSS 3 vectors as the specification does”.
import { describe, expect, it } from "vitest";
import {
  cvss3,
  debianRelease,
  fixedOf,
  ignored,
  nodeSecurityAfter,
  severityOf,
  targetOf,
  type Vuln,
} from "../src/security-osv.js";

// What the security watch asks OSV and how it reads the answers (ADR 0013).
describe("the security watch's reading of advisories", () => {
  it("scores CVSS 3 vectors as the specification does", () => {
    expect(cvss3("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H")).toBe(9.8);
    expect(cvss3("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H")).toBe(10);
    expect(cvss3("CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N")).toBe(3.1);
    expect(cvss3("CVSS:3.0/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N")).toBe(5.5);
    expect(cvss3("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N")).toBe(0);
    expect(cvss3("CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N")).toBeNull();
    expect(cvss3("CVSS:3.1/AV:X")).toBeNull();
  });

  it("maps inventory items to OSV packages, Debian by its release", () => {
    const items = [
      { kind: "package" as const, ecosystem: "Debian", name: "base-files", version: "13.8+deb13u1" },
      { kind: "package" as const, ecosystem: "Debian", name: "openssl", version: "3.5.1-1" },
    ];
    expect(debianRelease(items)).toBe("13");
    expect(targetOf(items[1]!, "13")).toEqual({ ecosystem: "Debian:13", name: "openssl", version: "3.5.1-1" });
    expect(targetOf(items[1]!, null)?.ecosystem).toBe("Debian");
    expect(targetOf({ kind: "package", ecosystem: "npm", name: "fastify", version: "5.6.2" }, null)).toEqual({
      ecosystem: "npm",
      name: "fastify",
      version: "5.6.2",
    });
    expect(targetOf({ kind: "component", ecosystem: "livekit", name: "livekit", version: "v1.13.11" }, null)).toEqual({
      ecosystem: "Go",
      name: "github.com/livekit/livekit-server",
      version: "1.13.11",
    });
    expect(
      targetOf({ kind: "component", ecosystem: "gvisor", name: "gvisor", version: "20261109.0" }, null),
    ).toBeNull();
  });

  it("takes the worst of the aggregator's label, the CVSS score and Debian's urgency", () => {
    const t = { ecosystem: "npm", name: "lodash", version: "4.17.20" };
    expect(severityOf({ id: "GHSA-1", database_specific: { severity: "MODERATE" } }, t)).toBe("medium");
    expect(
      severityOf(
        {
          id: "GHSA-2",
          database_specific: { severity: "MODERATE" },
          severity: [{ type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H" }],
        },
        t,
      ),
    ).toBe("critical");
    const debian = { ecosystem: "Debian:13", name: "openssl", version: "3.5.1-1" };
    const v: Vuln = {
      id: "DEBIAN-CVE-2026-1",
      affected: [{ package: { ecosystem: "Debian:13", name: "openssl" }, ecosystem_specific: { urgency: "high" } }],
    };
    expect(severityOf(v, debian)).toBe("high");
    expect(severityOf({ id: "GO-2026-1" }, { ecosystem: "Go", name: "stdlib", version: "1.27.0" })).toBe("unknown");
  });

  it("names the fixing versions for this package and leaves out withdrawn and unimportant ones", () => {
    const t = { ecosystem: "PyPI", name: "requests", version: "2.31.0" };
    const v: Vuln = {
      id: "GHSA-3",
      affected: [
        {
          package: { ecosystem: "PyPI", name: "Requests" },
          ranges: [{ events: [{ introduced: "0" }, { fixed: "2.32.0" }] }],
        },
        { package: { ecosystem: "PyPI", name: "other" }, ranges: [{ events: [{ fixed: "9.9" }] }] },
      ],
    };
    expect(fixedOf(v, t)).toEqual(["2.32.0"]);
    expect(ignored({ ...v, withdrawn: "2026-11-01T00:00:00Z" }, t)).toBe(true);
    const debian = { ecosystem: "Debian:13", name: "tar", version: "1.35" };
    expect(
      ignored(
        {
          id: "DEBIAN-CVE-2",
          affected: [
            { package: { ecosystem: "Debian:13", name: "tar" }, ecosystem_specific: { urgency: "unimportant" } },
          ],
        },
        debian,
      ),
    ).toBe(true);
    expect(ignored(v, t)).toBe(false);
  });

  it("finds the newest security release of Node's line after the one running", () => {
    const releases = [
      { version: "v27.1.0", security: true },
      { version: "v26.14.1", security: true },
      { version: "v26.14.0", security: false },
      { version: "v26.13.2", security: true },
      { version: "v26.13.1", security: true },
    ];
    expect(nodeSecurityAfter(releases, "26.13.1")).toBe("26.14.1");
    expect(nodeSecurityAfter(releases, "26.14.1")).toBeNull();
    expect(nodeSecurityAfter(releases, "27.1.0")).toBeNull();
  });
});
