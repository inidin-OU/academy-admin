/*
 * The DSA's duties in the console (the portal's ADR 0331): the register of authority orders (Art. 9,
 * 10, 18) for platform administrators only, each read and change with its purpose in the log; the
 * user numbers under Art. 24(3) from the portal's monthly sums, with the method and a CSV.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { lastSixMonths } from "../src/dsa.js";
import { companyPeriod } from "../src/time/company.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { connect } from "./db.js";

const config = { ...loadConfig(), logLevel: "silent" as const };
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let n = 0;
const origin = config.origin;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
  app = await buildApp(config, db);
});
afterAll(async () => {
  await sql`delete from dsa_recipient_months`;
  await app.close();
  await end();
});

async function member(roles: Role[]) {
  const email = `dsa${++n}-${Date.now()}@example.test`;
  const { id, startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const purpose = {
    "x-academy-access-purpose": "legal_duty",
    "x-academy-access-note": encodeURIComponent("Order of the police"),
  };
  return {
    id,
    get: (url: string, withPurpose = true) =>
      app.inject({ method: "GET", url, headers: { cookie, ...(withPurpose ? purpose : {}) } }),
    post: (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
    put: (url: string, payload: object) => app.inject({ method: "PUT", url, payload, headers: { cookie, origin } }),
  };
}
const audit = (staffId: string, action: string) =>
  db.admin<
    { detail: Record<string, unknown> }[]
  >`select detail from admin.audit where staff_id = ${staffId} and action = ${action} order by id`;
const why = { accessPurpose: "legal_duty", accessNote: "Order of the police" };

describe("authority orders (Art. 9, 10, 18 DSA)", () => {
  // Five team members, each signed up in full (start password, own password, second factor): a busy Windows
  // machine needs more than the 15 s of the local limit for that; 60 s as for the other cases that do so much.
  it("are recorded, read and updated by platform administrators only, each with its purpose in the log", async () => {
    const admin = await member(["admin"]);
    const order = {
      kind: "content",
      receivedAt: "2026-11-10T09:00:00Z",
      authority: "Politsei- ja Piirivalveamet",
      memberState: "ee",
      legalBasis: "Art. 9 DSA",
      reference: "PPA-1",
      items: "https://portal.example.test/o/x/courses/1",
      deadlineAt: "2026-11-12T09:00:00Z",
    };
    // Without a purpose, nothing is recorded or read.
    expect((await admin.post("/api/dsa/orders", order)).json().error).toBe("access_purpose_required");
    expect((await admin.get("/api/dsa/orders", false)).json().error).toBe("access_purpose_required");
    const created = await admin.post("/api/dsa/orders", { ...order, ...why });
    expect(created.statusCode).toBe(201);
    const o = created.json();
    expect(o).toMatchObject({
      kind: "content",
      memberState: "EE",
      status: "open",
      openSteps: ["action", "answer", "person"],
      deadlineAt: "2026-11-12T09:00:00.000Z",
    });
    expect((await admin.post("/api/dsa/orders", { ...order, memberState: "Estonia", ...why })).statusCode).toBe(400);

    // Done, answered, the person not told because the order forbids it until a date.
    // Thirty days ahead of now, not a fixed date that one day passes (ADR 0018): then the code asks to tell the person.
    const informAfter = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const updated = (
      await admin.put(`/api/dsa/orders/${o.id}`, {
        status: "done",
        actionTaken: "Course hidden",
        actionAt: "2026-11-10T10:00:00Z",
        answer: "Done as ordered.",
        answeredAt: "2026-11-10T11:00:00Z",
        personNotInformedReason: "The order forbids it for 30 days",
        personInformAfter: informAfter,
        ...why,
      })
    ).json();
    expect(updated).toMatchObject({ status: "done", answer: "Done as ordered.", openSteps: [] });
    expect((await admin.get(`/api/dsa/orders/${o.id}`)).json()).toMatchObject({
      actionTaken: "Course hidden",
      personInformAfter: informAfter,
    });
    expect((await admin.get("/api/dsa/orders")).json().orders.map((x: { id: string }) => x.id)).toContain(o.id);

    expect((await audit(admin.id, "authority_order_recorded"))[0]!.detail).toMatchObject({
      id: o.id,
      kind: "content",
      access: { purpose: "legal_duty" },
    });
    expect((await audit(admin.id, "authority_order_updated"))[0]!.detail).toMatchObject({
      id: o.id,
      changed: expect.arrayContaining(["status", "answer"]),
    });
    expect((await audit(admin.id, "authority_order_viewed")).length).toBe(1);
    expect((await audit(admin.id, "authority_orders_viewed")).length).toBe(1);

    // Everyone else of the team: not even the auditor, operations or support.
    for (const roles of [["auditor"], ["operations"], ["support"], ["accounting"]] as Role[][]) {
      const other = await member(roles);
      expect((await other.get("/api/dsa/orders")).statusCode, roles.join()).toBe(403);
      expect((await other.post("/api/dsa/orders", { ...order, ...why })).statusCode, roles.join()).toBe(403);
      expect((await other.put(`/api/dsa/orders/${o.id}`, { status: "open", ...why })).statusCode, roles.join()).toBe(
        403,
      );
    }
    expect((await app.inject({ method: "GET", url: "/api/dsa/orders" })).statusCode).toBe(401);
  }, 60_000);

  it("keeps an Art. 18 notification with its authority, without the steps of an order", async () => {
    const admin = await member(["admin"]);
    const o = (
      await admin.post("/api/dsa/orders", {
        kind: "art18",
        receivedAt: "2026-11-11T08:00:00Z",
        authority: "Politsei- ja Piirivalveamet",
        memberState: "EE",
        reference: "112 call 4711",
        actionTaken: "Told by phone, then by email with the links",
        actionAt: "2026-11-11T08:05:00Z",
        ...why,
      })
    ).json();
    expect(o).toMatchObject({ kind: "art18", openSteps: [] });
  });
});

describe("user numbers (Art. 24(3) DSA)", () => {
  it("averages the six full months before this one from the portal's sums, with the method and a CSV", async () => {
    const ops = await member(["operations"]);
    await sql`delete from dsa_recipient_months`;
    const window = lastSixMonths();
    // Four of the six months counted, and this month (not part of the average).
    const counts = [
      [window[2], 110, 10, 20, 3],
      [window[3], 210, 10, 20, 3],
      [window[4], 310, 10, 20, 3],
      [window[5], 410, 10, 20, 3],
    ] as const;
    for (const [m, all, outside, unknown, excluded] of counts) {
      await sql`insert into dsa_recipient_months (month, recipients, outside_eu, unknown, excluded) values (${m!}::date, ${all}, ${outside}, ${unknown}, ${excluded})`;
    }
    // fixed clock: this month in the company's zone (Europe/Helsinki), as the code takes it a moment later
    const thisMonth = companyPeriod("month").key;
    await sql`insert into dsa_recipient_months (month, recipients, outside_eu, unknown, excluded) values (${thisMonth}::date, 9999, 0, 0, 0)`;
    const r = (await ops.get("/api/dsa/recipients", false)).json();
    // In the EU: 100, 200, 300, 400 → 250; without the unknown ones 230.
    expect(r).toMatchObject({
      window,
      counted: window.slice(2),
      missing: window.slice(0, 2),
      averageInEu: 250,
      averageKnownInEu: 230,
    });
    expect(r.method.join(" ")).toContain("once per month");
    expect(r.months[0]).toMatchObject({ month: thisMonth, recipients: 9999 });

    const csv = await ops.get("/api/dsa/recipients.csv", false);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.body).toContain(": 250; months counted: 4 of 6");
    expect(csv.body).toContain(`${window[5]!.slice(0, 7)};400;20;10;410;3`);
    expect((await audit(ops.id, "dsa_recipients_exported"))[0]!.detail).toMatchObject({ averageInEu: 250, months: 4 });
    expect((await (await member(["support"])).get("/api/dsa/recipients", false)).statusCode).toBe(403);
  });
});
