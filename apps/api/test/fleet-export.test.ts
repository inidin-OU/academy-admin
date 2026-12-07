/**
 * The fleet's export in the console (the portal's ADR 0396, the console's ADR 0001): the ops_*
 * views and every server as the console read its probe, by role and number, never by address or
 * host name, and nothing that doesn't pass the fixed lists.
 */
import { type AddressInfo, createServer } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { type Db, type Sql } from "../src/db.js";
import {
  collect,
  database,
  loopback,
  parseTlsTargets,
  render,
  servers,
  startFleetExport,
  views,
} from "../src/fleet-export.js";
import type { Sample as ServerSample } from "../src/server-status.js";
import { connect } from "./db.js";

const now = Date.parse("2026-11-23T12:00:00Z");
const sample = (address: string, data: Record<string, unknown>): ServerSample => ({
  address,
  sampledAt: new Date(now - 60_000),
  data: {
    source: "probe",
    address,
    reachable: true,
    host: `secret-host-${address}`,
    cpus: 2,
    load: [1, 1, 1],
    memory: { totalBytes: 100, freeBytes: 25 },
    disks: [
      { path: "/", totalBytes: 100, freeBytes: 50 },
      { path: "/data", totalBytes: 100, freeBytes: 10 },
      { path: "/mnt/x", totalBytes: 100, freeBytes: 70 },
    ],
    ...data,
  } as ServerSample["data"],
});

describe("the servers in the fleet's export", () => {
  const out = servers(
    [
      sample("10.20.30.20", {
        roles: ["db"],
        services: [{ name: "redis-server", state: "failed" }],
        redis: { reachable: true, tls: true, error: null },
      }),
      sample("10.20.30.10", {
        roles: ["portal"],
        releases: [{ repo: "portal", commit: "0123456789abcdef0123456789abcdef01234567" }],
        dataDirs: [{ path: "/data", sizeBytes: 100, freeBytes: 10 }],
        dataFolders: [{ folder: "/var/lib/docker", bytes: 1, onDataDir: false }],
      }),
      sample("10.20.30.31", { roles: ["lab"], reachable: false }),
      sample("10.20.30.30", { roles: ["lab"] }),
    ],
    now,
  );
  const { text, dropped } = render(out);

  it("names them by role and number, never by address or host name", () => {
    expect(dropped).toBe(0);
    expect(text).not.toMatch(/10\.10\.10|secret-host/);
    expect(text).toContain('academy_server_up{role="lab",server="lab-1"} 1');
    expect(text).toContain('academy_server_up{role="lab",server="lab-2"} 0');
    expect(text).toContain('academy_server_load_per_cpu{role="portal",server="portal-1"} 0.5');
    expect(text).toContain('academy_server_disk_used_ratio{role="portal",server="portal-1",mount="/data"} 0.9');
    expect(text).toContain('academy_server_disk_used_ratio{role="portal",server="portal-1",mount="other"} 0.3');
    expect(text).toContain('academy_server_units_failed{role="db",server="db-1"} 1');
    expect(text).toContain('academy_server_data_folders_off_disk{role="portal",server="portal-1"} 1');
    expect(text).toContain(
      'academy_server_release_info{role="portal",server="portal-1",repo="portal",commit="0123456789abcdef0123456789abcdef01234567"} 1',
    );
    expect(text).toContain("academy_redis_tls_up 1");
  });

  it("drops what isn't on its lists and says how many", () => {
    const r = render([
      { name: "academy_queue_open", labels: { queue: "someone@example.org" }, value: 1 },
      { name: "node_load1", value: 1 },
    ]);
    expect(r.dropped).toBe(2);
    expect(r.text).toContain("academy_exporter_dropped_total 2");
  });

  it("answers on a loopback address only", () => {
    expect(loopback("127.0.0.1:9464")).toEqual({ host: "127.0.0.1", port: 9464 });
    expect(() => loopback("0.0.0.0:9464")).toThrow(/loopback|127\.0\.0\.1/);
    expect(() => loopback("10.20.30.10:9464")).toThrow();
  });
});

describe("the ops views and /metrics", () => {
  const config = { ...loadConfig(), logLevel: "silent" as const };
  let db: Db;
  let _sql: Sql;
  let end: () => Promise<void>;
  beforeAll(() => {
    ({ db, sql: _sql, end } = connect(config));
  });
  afterAll(async () => {
    await end();
  });

  it("reads the views, and every sample passes", async () => {
    const { text, dropped } = render([...(await database(db.core)), ...(await views(db.core))]);
    expect(dropped).toBe(0);
    expect(text).toContain("academy_db_size_bytes");
    expect(text).toMatch(/academy_queue_open\{queue="outbox"\}/);
  });

  it("answers GET /metrics and nothing else", async () => {
    // A port the system has just handed out, not a guess that another program may hold.
    const port = await new Promise<number>((done) => {
      const probe = createServer().listen(0, "127.0.0.1", () => {
        const free = (probe.address() as AddressInfo).port;
        probe.close(() => done(free));
      });
    });
    const server = startFleetExport(db, `127.0.0.1:${port}`, { error: () => undefined });
    await new Promise((r, fail) => server.once("listening", r).once("error", fail));
    try {
      const res = await fetch(`http://127.0.0.1:${port}/metrics`);
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).toContain('academy_exporter_source_ok{component="servers"} 1');
      expect(body).toContain('academy_exporter_source_ok{component="views"} 1');
      expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(404);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  it("says whether the portal API is ready, and watches certificates by role", async () => {
    const ready = await collect(
      db,
      { readyUrl: "https://api.example.test/readyz", tls: [] },
      async () => new Response("ok", { status: 200 }),
    );
    expect(ready).toContainEqual({ name: "academy_up", labels: { component: "api_ready" }, value: 1 });
    const down = await collect(
      db,
      { readyUrl: "https://api.example.test/readyz", tls: [{ role: "portal", host: "127.0.0.1", port: 1 }] },
      async () => {
        throw new Error("refused");
      },
    );
    expect(down).toContainEqual({ name: "academy_up", labels: { component: "api_ready" }, value: 0 });
    expect(down).toContainEqual({ name: "academy_tls_cert_valid", labels: { role: "portal" }, value: 0 });
    expect(render(down).dropped).toBe(0);
    expect(parseTlsTargets("portal=academy.example.org api=api.example.org:8443")).toEqual([
      { role: "portal", host: "academy.example.org", port: 443 },
      { role: "api", host: "api.example.org", port: 8443 },
    ]);
    expect(() => parseTlsTargets("portal=https://x")).toThrow(/role=host/);
  });
});
