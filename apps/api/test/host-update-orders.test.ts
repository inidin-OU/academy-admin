/**
 * The orders to the servers' update helpers (ADR 0029): what a request may hold, the text the helper reads and the
 * answer it sends, one open order per server, expiry, and the console's port that lets in only the certificate it
 * pinned for a server's probe at the address the server comes from.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { request, type Server } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { migrate, type Db } from "../src/db.js";
import { parseListen, startHostUpdateListener } from "../src/host-update-listener.js";
import {
  checkRequest,
  createOrder,
  nextOrder,
  orderText,
  parseResult,
  recordResult,
  type HostUpdateOrder,
} from "../src/host-update-orders.js";
import { connect } from "./db.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
let db: Db;
let end: () => Promise<void>;
const ADDRESS = "127.0.0.1";
const OTHER = "10.99.0.77";

const clean = async () => {
  await db.admin`delete from admin.host_update_orders where address in (${ADDRESS}, ${OTHER})`;
  await db.admin`delete from admin.host_update_helpers where address in (${ADDRESS}, ${OTHER})`;
  await db.admin`delete from admin.server_probe_pins where address in (${ADDRESS}, ${OTHER})`;
};
beforeAll(async () => {
  ({ db, end } = connect(config));
  await migrate(db.admin);
  await clean();
});
afterAll(async () => {
  await clean();
  await end();
});

const result = (id: string, lines: string[], output = "apt said this\n") =>
  ["academy-host-update-result 1", `id ${id}`, ...lines, "--- output", output].join("\n");

describe("what an order may hold", () => {
  it("takes exact packages for simulate and upgrade, services for restart, nothing for reboot", () => {
    expect(
      checkRequest({ address: OTHER, action: "simulate", packages: ["openssl=3.5.4-1~deb13u1"], staffId: null }),
    ).toMatchObject({ action: "simulate", packages: ["openssl=3.5.4-1~deb13u1"], expect: [], units: [] });
    expect(checkRequest({ address: OTHER, action: "restart", units: ["nginx.service"], staffId: null }).units).toEqual([
      "nginx.service",
    ]);
    const bad = [
      { action: "simulate", packages: ["openssl"] },
      { action: "simulate", packages: ["openssl=1; rm -rf /"] },
      { action: "simulate", packages: [] },
      { action: "upgrade", packages: ["openssl=3.5.4-1"] },
      { action: "restart", units: ["sshd.socket"] },
      { action: "restart", units: ["evil.service"] },
      { action: "reboot", units: ["nginx.service"] },
      { action: "install", packages: ["openssl=1"] },
    ] as const;
    for (const b of bad)
      expect(() => checkRequest({ address: OTHER, staffId: null, ...b } as never), JSON.stringify(b)).toThrow();
    expect(() => checkRequest({ address: "example.org", action: "reboot", staffId: null })).toThrow();
  });

  it("writes the text the helper reads, one field per line", () => {
    const o = {
      id: "0f8c1d2e-3a4b-4c5d-8e6f-001122334455",
      action: "upgrade",
      packages: ["openssl=3.5.4-1~deb13u1"],
      expect: ["libssl3t64=3.5.4-1~deb13u1", "openssl=3.5.4-1~deb13u1"],
      units: [],
      expiresAt: "2026-12-10T12:30:00.000Z",
    } as unknown as HostUpdateOrder;
    expect(orderText(o)).toBe(
      [
        "academy-host-update 1",
        "id 0f8c1d2e-3a4b-4c5d-8e6f-001122334455",
        "action upgrade",
        `expires ${Date.parse("2026-12-10T12:30:00Z") / 1000}`,
        "pkg openssl=3.5.4-1~deb13u1",
        "expect libssl3t64=3.5.4-1~deb13u1",
        "expect openssl=3.5.4-1~deb13u1",
        "",
      ].join("\n"),
    );
  });

  it("reads the helper's answer strictly, the output as text", () => {
    const id = "0f8c1d2e-3a4b-4c5d-8e6f-001122334455";
    const r = parseResult(
      result(id, [
        "status done",
        "reason ",
        "change libssl3t64\t3.5.1-1\t3.5.4-1~deb13u1\tDebian-Security:13/stable-security",
        "unit nginx.service active",
      ]),
    );
    expect(r).toEqual({
      id,
      status: "done",
      reason: "",
      changes: [
        {
          name: "libssl3t64",
          installed: "3.5.1-1",
          new: "3.5.4-1~deb13u1",
          origin: "Debian-Security:13/stable-security",
        },
      ],
      unitStates: [{ unit: "nginx.service", state: "active" }],
      output: "apt said this\n",
    });
    expect(parseResult(result(id, ["status done", "whatever else"]))).toBeNull();
    expect(parseResult(result(id, ["status maybe"]))).toBeNull();
    expect(parseResult("hello")).toBeNull();
  });

  it("listens only on a private address", () => {
    expect(parseListen("10.20.30.5:9101")).toEqual({ host: "10.20.30.5", port: 9101 });
    for (const bad of ["0.0.0.0:9101", "8.8.8.8:9101", "10.20.30.5", ":9101"]) expect(() => parseListen(bad)).toThrow();
  });
});

describe("the orders of a server", () => {
  it("keeps one open at a time, hands it out once and takes the answer once", async () => {
    const o = await createOrder(db, {
      address: OTHER,
      action: "simulate",
      packages: ["openssl=3.5.4-1~deb13u1"],
      staffId: null,
    });
    expect(o.state).toBe("waiting");
    await expect(createOrder(db, { address: OTHER, action: "reboot", staffId: null })).rejects.toMatchObject({
      kind: "busy",
    });
    const fetched = await nextOrder(db, OTHER);
    expect(fetched).toMatchObject({ id: o.id, state: "fetched" });
    expect(await nextOrder(db, OTHER)).toBeNull();
    const answer = parseResult(result(o.id, ["status refused", "reason openssl is not installed"]))!;
    expect(await recordResult(db, ADDRESS, answer)).toBe(false);
    expect(await recordResult(db, OTHER, answer)).toBe(true);
    expect(await recordResult(db, OTHER, answer)).toBe(false);
    const [row] = await db.admin<{ state: string; reason: string }[]>`
      select state, reason from admin.host_update_orders where id = ${o.id}`;
    expect(row).toEqual({ state: "refused", reason: "openssl is not installed" });
  });

  it("lets an order nobody fetched expire", async () => {
    const o = await createOrder(db, { address: OTHER, action: "reboot", staffId: null });
    await db.admin`update admin.host_update_orders set expires_at = now() - interval '1 minute' where id = ${o.id}`;
    expect(await nextOrder(db, OTHER)).toBeNull();
    const [row] = await db.admin<{ state: string }[]>`select state from admin.host_update_orders where id = ${o.id}`;
    expect(row!.state).toBe("expired");
  });
});

const haveOpenssl = spawnSync("openssl", ["version"]).status === 0;

describe.skipIf(!haveOpenssl)("the console's port for the helpers", () => {
  let server: Server;
  const port = 41000 + (process.pid % 2000);
  const dir = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), "host-update-"));
  const make = (name: string) => {
    const made = spawnSync("openssl", [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:P-256",
      "-nodes",
      "-days",
      "1",
      "-subj",
      `/CN=${name}`,
      "-keyout",
      join(dir, `${name}.key`),
      "-out",
      join(dir, `${name}.crt`),
    ]);
    if (made.status !== 0) throw new Error(`openssl: ${made.stderr}`);
    const pem = readFileSync(join(dir, `${name}.crt`), "utf8");
    const der = Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ""), "base64");
    const hex = createHash("sha256").update(der).digest("hex").toUpperCase();
    return { cert: pem, key: readFileSync(join(dir, `${name}.key`), "utf8"), fingerprint: hex.match(/../g)!.join(":") };
  };
  const call = (who: { cert: string; key: string }, method: string, path: string, body?: string) =>
    new Promise<{ status: number; text: string }>((resolve, reject) => {
      const req = request(
        { host: ADDRESS, port, path, method, cert: who.cert, key: who.key, rejectUnauthorized: false, agent: false },
        (res) => {
          let text = "";
          res.setEncoding("utf8").on("data", (d: string) => (text += d));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
        },
      );
      req.on("error", reject);
      req.end(body);
    });
  let probe: ReturnType<typeof make>;
  let stranger: ReturnType<typeof make>;

  beforeAll(async () => {
    make("console");
    probe = make("probe");
    stranger = make("stranger");
    await db.admin`insert into admin.server_probe_pins (address, cert_sha256) values (${ADDRESS}, ${probe.fingerprint})`;
    server = startHostUpdateListener(
      db,
      { listen: `${ADDRESS}:${port}`, certFile: join(dir, "console.crt"), keyFile: join(dir, "console.key") },
      { warn: () => undefined },
    );
    await new Promise<void>((ready) => server.once("listening", ready));
  });
  afterAll(() => new Promise<void>((done) => server.close(() => done())));

  it("answers only the certificate pinned for the server's probe", async () => {
    expect((await call(stranger, "GET", "/host-update/order")).status).toBe(403);
    expect((await call(probe, "GET", "/host-update/order")).status).toBe(204);
    const [seen] = await db.admin`select 1 from admin.host_update_helpers where address = ${ADDRESS}`;
    expect(seen).toBeTruthy();
  });

  it("hands out the order as text and takes the helper's answer to it", async () => {
    const o = await createOrder(db, { address: ADDRESS, action: "restart", units: ["nginx.service"], staffId: null });
    const got = await call(probe, "GET", "/host-update/order");
    expect(got.status).toBe(200);
    expect(got.text).toContain(`id ${o.id}\naction restart\n`);
    expect(got.text).toContain("unit nginx.service\n");
    const path = `/host-update/orders/${o.id}/result`;
    expect((await call(stranger, "POST", path, result(o.id, ["status done"]))).status).toBe(403);
    expect((await call(probe, "POST", path, "not an answer")).status).toBe(400);
    expect((await call(probe, "POST", path, result(o.id, ["status done", "unit nginx.service active"]))).status).toBe(
      204,
    );
    expect((await call(probe, "POST", path, result(o.id, ["status done"]))).status).toBe(409);
    const [row] = await db.admin<{ state: string; unitStates: unknown }[]>`
      select state, unit_states from admin.host_update_orders where id = ${o.id}`;
    expect(row).toEqual({ state: "done", unitStates: [{ unit: "nginx.service", state: "active" }] });
  });
});
