// Exercises the operator's data (the portal's platform_operator) with in-process HTTP requests.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
const origin = config.origin;
let n = 0;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
  await sql`delete from platform_legal_texts`;
  await sql`delete from platform_operator`;
});
afterAll(async () => {
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `op${++n}-${Date.now()}@example.test`;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Operator ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
    del: (url: string) => app.inject({ method: "DELETE", url, headers: { cookie, origin } }),
  };
}

// A 2 × 3 PNG: its IHDR names the size.
const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000002000000030806000000", "hex");

describe("the operator's data (the portal's platform_operator)", () => {
  it("starts with the portal's defaults and every open point of the contracts", async () => {
    const ops = await member(["operations"]);
    const view = (await ops.get("/api/operator")).json();
    expect(view.operator).toMatchObject({ operationMode: "single", productName: "Academy", companyName: null });
    expect(view.openPoints).toEqual([
      "companyName",
      "address",
      "governingLaw",
      "courts",
      "privacyContact",
      "dpaSubProcessors",
      "dpaMeasures.3",
      "dpaMeasures.4",
      "dpaMeasures.8",
      "dpaMeasures.11",
      "dpaMeasures.12",
    ]);
  });

  it("saves fields into the one row as the portal reads them, and audits who did", async () => {
    const ops = await member(["operations"]);
    const res = await ops.put("/api/operator", {
      productName: "Example Academy",
      companyName: "Example Ltd",
      address: "1 Main Street\nUTC\nEstonia",
      email: "info@example.test",
      governingLaw: "the applicable law",
      courts: "the courts of UTC",
      privacyContact: "Pat, privacy@example.test",
      websiteUrl: "https://www.example.test",
      dpaRevision: "2",
      dpaSubProcessors: [{ name: "Host Ltd", service: "servers", location: "France", when: "always" }],
      dpaMeasures: {
        "3": "Nightly backups.",
        "4": "Yearly review.",
        "8": "Data centre access control.",
        "11": "ISMS.",
        "12": "ISO 27001 of the host.",
        "5": "",
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().openPoints).toEqual([]);
    const [row] = await sql<
      {
        productName: string;
        address: string;
        dpaMeasures: Record<string, string>;
        dpaSubProcessors: unknown[];
        updatedBy: string | null;
      }[]
    >`
      select product_name, address, dpa_measures, dpa_sub_processors, updated_by from platform_operator where id`;
    expect(row).toMatchObject({
      productName: "Example Academy",
      address: "1 Main Street\nUTC\nEstonia",
      updatedBy: null,
    });
    // An empty measure is left out: the portal keeps its own text for it.
    expect(row!.dpaMeasures).toEqual({
      "3": "Nightly backups.",
      "4": "Yearly review.",
      "8": "Data centre access control.",
      "11": "ISMS.",
      "12": "ISO 27001 of the host.",
    });
    expect(row!.dpaSubProcessors).toHaveLength(1);
    const [entry] = await db.admin<
      { detail: { changed: string[] } }[]
    >`select detail from admin.audit where action = 'operator_saved' order by id desc limit 1`;
    expect(entry!.detail.changed).toContain("companyName");
  });

  it("keeps what each revision changes beside it, for the portal's notice (its ADR 0377)", async () => {
    const ops = await member(["operations"]);
    const notesOf = async () =>
      (
        await sql<
          { notes: Record<string, string> | null }[]
        >`select dpa_revision_changes as notes from platform_operator where id`
      )[0]!.notes;
    await sql`update platform_operator set dpa_revision_changes = null where id`;

    const first = await ops.put("/api/operator", {
      dpaRevision: "7",
      dpaRevisionNote: "  Annex 3: a backup provider is added.  ",
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().operator).toMatchObject({
      dpaRevision: "7",
      dpaRevisionNote: "Annex 3: a backup provider is added.",
    });
    expect(await notesOf()).toEqual({ "7": "Annex 3: a backup provider is added." });

    // A new revision starts without a note; the earlier one keeps its own.
    const next = await ops.put("/api/operator", { dpaRevision: "8", dpaRevisionNote: "" });
    expect(next.json().operator).toMatchObject({ dpaRevision: "8", dpaRevisionNote: null });
    expect(await notesOf()).toEqual({ "7": "Annex 3: a backup provider is added." });
    // The note alone, on the current revision; an empty one removes it.
    await ops.put("/api/operator", { dpaRevisionNote: "Annex 2 no. 3: hourly backups." });
    expect(await notesOf()).toEqual({
      "7": "Annex 3: a backup provider is added.",
      "8": "Annex 2 no. 3: hourly backups.",
    });
    await ops.put("/api/operator", { dpaRevisionNote: "" });
    expect(await notesOf()).toEqual({ "7": "Annex 3: a backup provider is added." });

    // Without a revision there is nothing to note; too long is refused.
    const none = await ops.put("/api/operator", { dpaRevision: "", dpaRevisionNote: "Something." });
    expect(none.json().error).toBe("note_without_revision");
    expect((await ops.put("/api/operator", { dpaRevisionNote: "x".repeat(2001) })).statusCode).toBe(400);
    const [entry] = await db.admin<
      { detail: { changed: string[] } }[]
    >`select detail from admin.audit where action = 'operator_saved' order by id desc limit 1`;
    expect(entry!.detail.changed).toEqual(["dpaRevisionNote"]);
  });

  it("refuses what the portal's checks would refuse, and readers", async () => {
    const ops = await member(["operations"]);
    expect((await ops.put("/api/operator", { websiteUrl: "ftp://x" })).statusCode).toBe(400);
    expect((await ops.put("/api/operator", { operationMode: "both" })).statusCode).toBe(400);
    expect((await ops.put("/api/operator", { productName: "" })).statusCode).toBe(400);
    expect((await ops.put("/api/operator", { unknown: "x" })).statusCode).toBe(400);
    const support = await member(["support"]);
    expect((await support.put("/api/operator", { productName: "Mine" })).statusCode).toBe(403);
  });

  it("takes a logo by its own size, shows it as a picture only, and removes it", async () => {
    const ops = await member(["operations"]);
    const saved = await ops.put("/api/operator/logo", {
      type: "image/png",
      data: png.toString("base64"),
      width: 999,
      height: 999,
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().logo).toMatchObject({ type: "image/png", width: 2, height: 3 });
    const shown = await ops.get("/api/operator/logo");
    expect(shown.headers["content-type"]).toBe("image/png");
    expect(String(shown.headers["content-security-policy"])).toContain("sandbox");
    expect((await ops.del("/api/operator/logo")).json().logo).toBeNull();
  });

  it("gives every signed-in team member the brand for the header, and nobody before sign-in", async () => {
    const ops = await member(["operations"]);
    const support = await member(["support"]);
    await ops.put("/api/operator", { productName: "Example Academy", logoAlt: "Example" });
    expect((await support.get("/api/brand")).json()).toEqual({ productName: "Example Academy", logo: null });
    expect((await support.get("/api/brand/logo")).statusCode).toBe(404);
    await ops.put("/api/operator/logo", { type: "image/png", data: png.toString("base64"), width: 1, height: 1 });
    const brand = (await support.get("/api/brand")).json();
    expect(brand.logo).toMatchObject({ width: 2, height: 3, alt: "Example" });
    const logo = await support.get("/api/brand/logo");
    expect(logo.statusCode).toBe(200);
    expect(logo.headers["content-type"]).toBe("image/png");
    expect(String(logo.headers["content-security-policy"])).toContain("sandbox");
    expect(logo.rawPayload.equals(png)).toBe(true);
    for (const url of ["/api/brand", "/api/brand/logo"])
      expect((await app.inject({ method: "GET", url })).statusCode).toBe(401);
    await ops.del("/api/operator/logo");
  });

  it("refuses a file that isn't what it says, and an SVG with a script or an outside link", async () => {
    const ops = await member(["operations"]);
    const put = (type: string, body: string) =>
      ops.put("/api/operator/logo", { type, data: Buffer.from(body).toString("base64"), width: 10, height: 10 });
    expect((await put("image/png", "not a png")).json().error).toBe("logo_invalid");
    expect((await put("image/svg+xml", "<svg><script>alert(1)</script></svg>")).json().error).toBe("logo_invalid");
    expect((await put("image/svg+xml", '<svg onload="x()"></svg>')).json().error).toBe("logo_invalid");
    expect((await put("image/svg+xml", '<svg><image xlink:href="https://evil.test/x.png"/></svg>')).json().error).toBe(
      "logo_invalid",
    );
    expect(
      (
        await put(
          "image/svg+xml",
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
        )
      ).statusCode,
    ).toBe(200);
  });
});
