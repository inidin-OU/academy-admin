/**
 * The console reads every server's host probe itself (ADR 0001): with its own client certificate,
 * the probe's certificate pinned at first contact, the result in its own schema, and a platform
 * ticket for a server that doesn't answer. The probe here is a local HTTPS server that, like
 * node_exporter with RequireAndVerifyClientCert, answers only the client certificate it was given.
 * Certificates are made with openssl as deploy/update.sh and the portal's deploy/host-probe/install.sh do.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig, parseHostProbes } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import {
  fetchProbe,
  machineOf,
  parseMetrics,
  probeAlerts,
  probeTargets,
  readProbe,
  redisAnswers,
  type ProbeData,
} from "../src/server-probes.js";
import { connect } from "./db.js";

const bash =
  process.platform === "win32" && existsSync("C:/Program Files/Git/bin/bash.exe")
    ? "C:/Program Files/Git/bin/bash.exe"
    : "bash";
const dir = mkdtempSync(join(tmpdir(), "server-probe-")).replace(/\\/g, "/");
let n = 0;
function openssl(args: string): void {
  const r = spawnSync(bash, ["-c", `openssl ${args}`], {
    encoding: "utf8",
    env: { ...process.env, MSYS_NO_PATHCONV: "1" },
  });
  if (r.status !== 0) throw new Error(`openssl ${args}: ${r.stderr}`);
}
function selfSigned(subject: string, ext: string): { cert: string; key: string } {
  const f = `${dir}/c-${++n}`;
  openssl(
    `req -x509 -new -nodes -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -days 30 -subj "/CN=${subject}" ${ext} -keyout "${f}.key" -out "${f}.crt"`,
  );
  return { cert: readFileSync(`${f}.crt`, "utf8"), key: readFileSync(`${f}.key`, "utf8") };
}
const clientCert = () =>
  selfSigned(
    "academy console host probe client",
    '-addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,digitalSignature,keyCertSign" -addext "extendedKeyUsage=clientAuth"',
  );
const probeCert = () =>
  selfSigned("probe", '-addext "subjectAltName=IP:127.0.0.1" -addext "extendedKeyUsage=serverAuth"');

const METRICS = `# HELP node_load1 1m load average.
node_load1 0.5
node_load5 1.5
node_load15 2
node_cpu_seconds_total{cpu="0",mode="idle"} 900
node_cpu_seconds_total{cpu="0",mode="user"} 100
node_cpu_seconds_total{cpu="1",mode="idle"} 800
node_cpu_seconds_total{cpu="1",mode="iowait"} 100
node_cpu_seconds_total{cpu="1",mode="system"} 100
node_memory_MemTotal_bytes 8e+09
node_memory_MemAvailable_bytes 2e+09
node_filesystem_size_bytes{device="/dev/sda1",fstype="ext4",mountpoint="/"} 1e+11
node_filesystem_avail_bytes{device="/dev/sda1",fstype="ext4",mountpoint="/"} 4e+10
node_filesystem_size_bytes{device="/dev/sdb1",fstype="ext4",mountpoint="/data"} 5e+11
node_filesystem_avail_bytes{device="/dev/sdb1",fstype="ext4",mountpoint="/data"} 4.5e+11
node_filesystem_size_bytes{device="/dev/sdb1",fstype="ext4",mountpoint="/var/lib/postgresql"} 5e+11
node_filesystem_avail_bytes{device="/dev/sdb1",fstype="ext4",mountpoint="/var/lib/postgresql"} 4.5e+11
node_filesystem_size_bytes{device="tmpfs",fstype="tmpfs",mountpoint="/tmp"} 1e+09
node_filesystem_size_bytes{device="overlay",fstype="overlay",mountpoint="/var/lib/docker/overlay2/x/merged"} 1e+11
node_systemd_unit_state{name="postgresql@17-main.service",state="active",type="forking"} 1
node_systemd_unit_state{name="postgresql@17-main.service",state="failed",type="forking"} 0
node_systemd_unit_state{name="redis-server.service",state="failed",type="notify"} 1
node_uname_info{domainname="(none)",machine="x86_64",nodename="db-1",release="6.12.0-1-amd64",sysname="Linux",version="#1 SMP"} 1
node_boot_time_seconds 1000
node_time_seconds 4600.5
academy_release_info{repo="portal",commit="0123456789abcdef0123456789abcdef01234567"} 1
academy_release_info{repo="../etc",commit="0123456"} 1
academy_data_dir_size_bytes{data_dir="/data"} 5e+11
academy_data_dir_free_bytes{data_dir="/data"} 4.5e+11
academy_data_folder_bytes{folder="/var/lib/academy"} 1e+09
academy_data_folder_on_data_dir{folder="/var/lib/academy"} 1
academy_data_folder_bytes{folder="/var/lib/docker"} 2e+09
academy_data_folder_on_data_dir{folder="/var/lib/docker"} 0
academy_data_folder_bytes{folder="/var/../etc"} 1
`;

describe("a probe's answer", () => {
  it("reads the metrics it knows, labels with escapes included", () => {
    expect(parseMetrics('a{x="1\\"2",y="z"} 3\n# comment\nb 4e+2\nnot a metric\nc NaN\n')).toEqual([
      { name: "a", labels: { x: '1"2', y: "z" }, value: 3 },
      { name: "b", labels: {}, value: 400 },
    ]);
  });

  it("makes a sample: one disk per device, units in their state, well-formed commits and data folders only", () => {
    const s = machineOf(parseMetrics(METRICS), null);
    expect(s).toMatchObject({
      host: "db-1",
      platform: "Linux 6.12.0-1-amd64",
      cpus: 2,
      load: [0.5, 1.5, 2],
      memory: { totalBytes: 8e9, freeBytes: 2e9 },
      uptimeSeconds: 3601,
    });
    expect(s.disks!.map((d) => d.path)).toEqual(["/", "/data"]);
    expect(s.services).toEqual([
      { name: "postgresql@17-main", state: "active" },
      { name: "redis-server", state: "failed" },
    ]);
    expect(s.releases).toEqual([{ repo: "portal", commit: "0123456789abcdef0123456789abcdef01234567" }]);
    expect(s.dataDirs).toEqual([{ path: "/data", sizeBytes: 5e11, freeBytes: 4.5e11 }]);
    expect(s.dataFolders).toEqual([
      { folder: "/var/lib/academy", bytes: 1e9, onDataDir: true },
      { folder: "/var/lib/docker", bytes: 2e9, onDataDir: false },
    ]);
    expect(s.cpu!.busy).toBeNull();
    expect(
      machineOf(parseMetrics(METRICS.replace('mode="user"} 100', 'mode="user"} 400')), { cpu: s.cpu } as ProbeData).cpu!
        .busy,
    ).toBe(1);
  });

  it("takes HOST_PROBES as roles@address, one entry per address", () => {
    expect(parseHostProbes("portal,lab@10.0.0.1 db@10.0.0.2 admin@10.0.0.1")).toEqual([
      { address: "10.0.0.1", roles: ["portal", "lab", "admin"] },
      { address: "10.0.0.2", roles: ["db"] },
    ]);
    expect(parseHostProbes(undefined)).toEqual([]);
    expect(() => parseHostProbes("db@example.com")).toThrow(/roles@address/);
  });
});

describe("reading a probe", () => {
  const config = { ...loadConfig(), logLevel: "silent" as const };
  let db: Db;
  let sql: Sql;
  let end: () => Promise<void>;
  let server: Server;
  let port = 0;
  let answers = 0;
  const client = clientCert();
  const other = clientCert();
  const start = (cert: { cert: string; key: string }) =>
    new Promise<void>((resolve) => {
      server = createServer(
        { ...cert, requestCert: true, rejectUnauthorized: true, ca: client.cert, minVersion: "TLSv1.3" },
        (req, res) => {
          answers++;
          res.writeHead(req.url === "/metrics" ? 200 : 404, { "content-type": "text/plain" }).end(METRICS);
        },
      ).listen(port, "127.0.0.1", () => {
        port = (server.address() as AddressInfo).port;
        resolve();
      });
    });
  const probe = () => ({ port, ...client, redisTlsPort: 1, ca: null });
  const clean = async () => {
    await db.admin`delete from admin.server_probe_pins where address = '127.0.0.1'`;
    await db.admin`delete from admin.server_samples where address = '127.0.0.1'`;
    await db.admin`delete from admin.server_history where address = '127.0.0.1'`;
    await db.admin`delete from admin.server_alerts where key like '%127.0.0.1%'`;
  };

  beforeAll(async () => {
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    await clean();
    await start(probeCert());
  });
  afterAll(async () => {
    server.close();
    await clean();
    await end();
  });

  it("gets no answer without the client certificate it knows", async () => {
    const before = answers;
    await expect(fetchProbe("127.0.0.1", port, other, null)).rejects.toMatchObject({
      kind: expect.stringMatching(/certificate|unreachable/),
    });
    expect(answers).toBe(before);
  });

  it("pins the probe's certificate at first contact and keeps the server in the console's schema", async () => {
    const data = await readProbe(db, { address: "127.0.0.1", roles: ["db"] }, probe());
    expect(data).toMatchObject({ source: "probe", host: "db-1", reachable: true, error: null, roles: ["db"] });
    // On the database server: PostgreSQL through the console's own connection, Redis only by its TLS port.
    expect(data.database!.version).toMatch(/^\d+/);
    expect(data.redis).toMatchObject({ reachable: false, tls: false });
    const [pin] = await db.admin<
      { certSha256: string }[]
    >`select cert_sha256 from admin.server_probe_pins where address = '127.0.0.1'`;
    expect(pin!.certSha256).toBe(data.cert);
    const [row] = await db.admin<
      { data: ProbeData }[]
    >`select data from admin.server_samples where address = '127.0.0.1'`;
    expect(row!.data.disks!.map((d) => d.path)).toEqual(["/", "/data"]);
    const [h] = await db.admin<
      { n: number }[]
    >`select count(*)::int as n from admin.server_history where address = '127.0.0.1'`;
    expect(h!.n).toBeGreaterThan(0);
  });

  it("refuses another certificate later and keeps what it last read, marked as not answering", async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await start(probeCert());
    const data = await readProbe(db, { address: "127.0.0.1", roles: ["db"] }, probe());
    expect(data).toMatchObject({
      reachable: false,
      host: "db-1",
      errorKind: "certificate",
      error: expect.stringMatching(/another certificate/),
    });
    expect(data.lastOkAt).not.toBeNull();
    expect(data.disks!.map((d) => d.path)).toEqual(["/", "/data"]);
    // "Accept the new certificate" removes the pin: the next read pins the new one.
    await db.admin`delete from admin.server_probe_pins where address = '127.0.0.1'`;
    expect(await readProbe(db, { address: "127.0.0.1", roles: ["db"] }, probe())).toMatchObject({
      reachable: true,
      unreachableSince: null,
    });
  });

  it("opens a platform ticket for a server silent for ten minutes and a failed unit, and says when it is back", async () => {
    const deps = { db, page: "https://admin.example.test/server", log: { warn: () => undefined } };
    const silent = {
      source: "probe",
      host: "db-1",
      address: "127.0.0.1",
      roles: ["db"],
      labNode: null,
      reachable: false,
      error: "the server can't be reached",
      errorKind: "unreachable",
      checkedAt: new Date().toISOString(),
      lastOkAt: null,
      unreachableSince: new Date(Date.now() - 11 * 60_000).toISOString(),
      cert: null,
    } as ProbeData;
    await probeAlerts(deps, silent);
    const [a] = await db.admin<
      { ticketId: string }[]
    >`select ticket_id from admin.server_alerts where key = 'probe:127.0.0.1'`;
    const [t] = await sql<
      { queue: string; category: string; priority: string; subject: string }[]
    >`select queue, category, priority, subject from support_tickets where id = ${a!.ticketId}`;
    expect(t).toMatchObject({
      queue: "platform",
      category: "server",
      priority: "urgent",
      subject: expect.stringMatching(/db-1 .*doesn't answer/),
    });
    // Once only.
    await probeAlerts(deps, silent);
    const [count] = await sql<
      { n: number }[]
    >`select count(*)::int as n from support_tickets where subject = ${t!.subject}`;
    expect(count!.n).toBe(1);
    const back = machineOf(parseMetrics(METRICS), null);
    await probeAlerts(deps, { ...silent, ...back, reachable: true, error: null, unreachableSince: null });
    expect(await db.admin`select 1 from admin.server_alerts where key = 'probe:127.0.0.1'`).toHaveLength(0);
    const messages = await sql<
      { body: string }[]
    >`select body from support_ticket_messages where ticket_id = ${a!.ticketId} order by created_at`;
    expect(messages.at(-1)!.body).toMatch(/Back to normal: db-1/);
    // redis-server is failed in METRICS: a ticket of its own.
    expect(await db.admin`select 1 from admin.server_alerts where key = 'unit:127.0.0.1:redis-server'`).toHaveLength(1);
    await sql`delete from support_tickets where subject like '%127.0.0.1%'`;
  });

  it("finds the lab nodes by their address, beside the servers of HOST_PROBES", async () => {
    const name = `probe-${Date.now().toString(36)}`;
    // A subnet of this test's own (no other test uses 10.231.x): the same on every run.
    const ip = 77;
    await sql`insert into lab_nodes (name, address, token_hash) values (${name}, ${`https://10.231.${ip}.30:7071`}, ${`h-${name}`})`;
    try {
      const targets = await probeTargets(db.core, [
        { address: `10.231.${ip}.30`, roles: ["lab"] },
        { address: `10.231.${ip}.20`, roles: ["db"] },
      ]);
      expect(targets.filter((t) => t.address.startsWith(`10.231.${ip}.`))).toEqual([
        { address: `10.231.${ip}.30`, roles: ["lab"], labNode: name },
        { address: `10.231.${ip}.20`, roles: ["db"] },
      ]);
    } finally {
      await sql`delete from lab_nodes where name = ${name}`;
    }
  });

  it("checks Redis only by a TLS handshake: nothing listening is not reachable", async () => {
    expect(await redisAnswers("127.0.0.1", 1, null, 1000)).toMatchObject({ reachable: false, tls: false });
    expect(await redisAnswers("127.0.0.1", port, null, 1000)).toMatchObject({ reachable: true, tls: true });
  });
});
