/**
 * The DSA's duties of the platform's team (the portal's ADR 0331; its docs/dsa-procedures.md).
 *
 * Authority orders: a register of the console's own (admin.authority_orders, migration 0004) for
 * orders to act against illegal content (Art. 9), to provide information (Art. 10), and the team's
 * notifications under Art. 18. Platform administrators only: an order names people and content. Each
 * read and change states its purpose and lands in the console's log (as people's data, privacy.ts).
 * The procedure is for one person; nothing here acts on the portal: removing content or giving
 * information happens where it lives, and is noted here.
 *
 * User numbers (Art. 24(3)): the portal counts the recipients of each month (its
 * src/compliance/dsa-recipients.ts); the console averages the last six full months, explains how
 * and gives a CSV for the answer.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { AccessFields, accessOf, readAccess } from "./privacy.js";
import { now as clockNow } from "./time/clock.js";
import { addMonthKeys, companyDay, companyPeriod } from "./time/company.js";

/** The kinds of entry: an order against content, an order for information, an Art. 18 notification. */
export const ORDER_KINDS = ["content", "information", "art18"] as const;
/** Where an order stands. */
export const ORDER_STATUSES = ["open", "done", "refused"] as const;

const when = z.iso.datetime({ offset: true }).nullable().optional();
const text = (max: number) => z.string().trim().max(max).default("");
/** An order's fields as the form and the register take them. */
export const OrderFields = z.object({
  kind: z
    .enum(ORDER_KINDS)
    .describe(
      "content: an order to act against illegal content (Art. 9); information: an order to provide information (Art. 10); art18: a notification the team made under Art. 18",
    ),
  receivedAt: z.iso
    .datetime({ offset: true })
    .describe("When the order came in (for art18: when the notification was made)"),
  authority: z.string().trim().min(2).max(300).describe("The authority, as it names itself"),
  memberState: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, "a two-letter country code")
    .describe("The authority's member state (ISO code, e.g. EE)"),
  legalBasis: text(1000).describe("The legal basis the order names"),
  reference: text(200).describe("The authority's reference"),
  items: text(4000).describe("The items concerned: links or ids, one per line"),
  deadlineAt: when.describe("The deadline the order sets"),
  status: z.enum(ORDER_STATUSES).default("open"),
  actionTaken: text(4000).describe("What was done (removed, disabled, information given) "),
  actionAt: when,
  answer: text(4000).describe("The answer sent to the authority"),
  answeredAt: when,
  personInformedAt: when.describe("When the person concerned was told (Art. 9(5), 10(5))"),
  personNotInformedReason: text(1000).describe("Why the person wasn't told (e.g. the order forbids it)"),
  personInformAfter: when.describe("Until when the order forbids telling the person"),
  notes: text(4000),
});
/** An order's fields with the access purpose every route about a person takes. */
export const SaveOrder = OrderFields.extend(AccessFields);
const UpdateOrder = OrderFields.partial().extend(AccessFields);
const Id = z.object({ id: z.uuid() });

const COLUMNS = {
  kind: "kind",
  receivedAt: "received_at",
  authority: "authority",
  memberState: "member_state",
  legalBasis: "legal_basis",
  reference: "reference",
  items: "items",
  deadlineAt: "deadline_at",
  status: "status",
  actionTaken: "action_taken",
  actionAt: "action_at",
  answer: "answer",
  answeredAt: "answered_at",
  personInformedAt: "person_informed_at",
  personNotInformedReason: "person_not_informed_reason",
  personInformAfter: "person_inform_after",
  notes: "notes",
} as const;
type Field = keyof typeof COLUMNS;
const DATES = new Set<Field>([
  "receivedAt",
  "deadlineAt",
  "actionAt",
  "answeredAt",
  "personInformedAt",
  "personInformAfter",
]);

/** What an order still lacks, for the register's list: the answer, telling the person. */
function openSteps(o: Record<string, unknown>): string[] {
  const steps: string[] = [];
  if (o.kind !== "art18" && !o.actionAt && o.status === "open") steps.push("action");
  if (o.kind !== "art18" && !o.answeredAt) steps.push("answer");
  if (o.kind !== "art18" && !o.personInformedAt && !o.personNotInformedReason) steps.push("person");
  if (o.personInformAfter && !o.personInformedAt && new Date(o.personInformAfter as string) <= new Date())
    steps.push("person_now");
  return steps;
}

/** The six months before `now` in the company's zone (UTC), oldest first, as "YYYY-MM-01". */
export function lastSixMonths(now = clockNow()): string[] {
  const current = companyPeriod("month", now).key.slice(0, 7);
  const out: string[] = [];
  for (let i = 6; i >= 1; i--) out.push(`${addMonthKeys(current, -i)}-01`);
  return out;
}

/** One counted month of recipients, with those in the EU worked out. */
export interface RecipientMonth {
  month: string;
  recipients: number;
  outsideEu: number;
  unknown: number;
  excluded: number;
  inEu: number;
  computedAt: string;
}

/** The method as the console states it (and the CSV repeats). */
export const RECIPIENT_METHOD = [
  "Average monthly active recipients of the service in the EU (Art. 24(2) and (3) DSA), over the six full calendar months before the current one, in the company's time zone (UTC).",
  "A recipient is an account that signed in during the month (free learners and organisations' staff and learners alike), or a membership without an account; each counts once per month. A session lasts at most 8 hours, so using the platform in a month means signing in that month.",
  "Left out and counted apart: the platform's own team and the test accounts of maintenance windows.",
  "Country: the seat of the account's organisation where known. Recipients without a known country are counted as in the EU; their number is shown apart. A person with several separate accounts may count more than once, so the number errs on the high side.",
  "Counted by the portal every hour; the account ids of a month are deleted two months later, its sums are kept.",
];

/** What the order routes share: both databases, the log, the administrators' guard and an order's view. */
function dsaContext(db: Db, config: Config) {
  const sql = db.core;
  const admin = db.admin;
  const auth = new Auth(db.admin, config);
  const admins = {
    preHandler: guard("dsaOrders", "write", "only the platform's administrators handle orders of authorities"),
  };

  const view = (r: Record<string, unknown>) => {
    const o: Record<string, unknown> = { id: r.id };
    for (const k of Object.keys(COLUMNS) as Field[])
      o[k] = DATES.has(k) ? ((r[k] as Date | null)?.toISOString() ?? null) : r[k];
    o.createdAt = (r.createdAt as Date).toISOString();
    o.updatedAt = (r.updatedAt as Date).toISOString();
    o.createdBy = r.createdByName ?? null;
    o.openSteps = openSteps(o);
    return o;
  };
  const select = () =>
    admin`select o.*, s.name as created_by_name from admin.authority_orders o left join admin.staff s on s.id = o.created_by`;

  return { sql, admin, auth, admins, view, select };
}

type DsaContext = ReturnType<typeof dsaContext>;

/** The register of authority orders: the list, one order, recording one and updating it. */
function registerOrders(app: FastifyInstance, ctx: DsaContext) {
  const { sql, admin, auth, admins, view, select } = ctx;

  // ── Authority orders (Art. 9, 10) and Art. 18 notifications ─────────────

  app.get("/api/dsa/orders", admins, async (req) => {
    const access = await readAccess(sql, req);
    const rows = await admin<Record<string, unknown>[]>`${select()} order by o.received_at desc limit 500`;
    await auth.audit(req.staff!.id, "authority_orders_viewed", { count: rows.length, access }, req.ip);
    return { orders: rows.map(view) };
  });

  app.get<{ Params: { id: string } }>("/api/dsa/orders/:id", admins, async (req) => {
    const { id } = Id.parse(req.params);
    const access = await readAccess(sql, req);
    const [row] = await admin<Record<string, unknown>[]>`${select()} where o.id = ${id}`;
    if (!row) throw new AuthError(404, "not_found", "no such order");
    await auth.audit(req.staff!.id, "authority_order_viewed", { id, access }, req.ip);
    return view(row);
  });

  app.post("/api/dsa/orders", admins, async (req, reply) => {
    const access = await accessOf(sql, req.body);
    const body = OrderFields.parse(req.body);
    const values = Object.fromEntries(
      (Object.keys(COLUMNS) as Field[]).map((k) => [COLUMNS[k], (body[k] ?? null) as never]),
    );
    const [row] = await admin<Record<string, unknown>[]>`
      insert into admin.authority_orders ${admin({ ...values, created_by: req.staff!.id, updated_by: req.staff!.id } as never)} returning id`;
    const id = row!.id as string;
    await auth.audit(
      req.staff!.id,
      "authority_order_recorded",
      { id, kind: body.kind, authority: body.authority, memberState: body.memberState, access },
      req.ip,
    );
    const [full] = await admin<Record<string, unknown>[]>`${select()} where o.id = ${id}`;
    return reply.code(201).send(view(full!));
  });

  app.put<{ Params: { id: string } }>("/api/dsa/orders/:id", admins, async (req) => {
    const { id } = Id.parse(req.params);
    const access = await accessOf(sql, req.body);
    const body = UpdateOrder.parse(req.body);
    const changed = (Object.keys(COLUMNS) as Field[]).filter((k) => k in (req.body as object) && body[k] !== undefined);
    if (!changed.length) throw new AuthError(400, "nothing_changed", "change at least one field");
    const values = Object.fromEntries(changed.map((k) => [COLUMNS[k], (body[k] ?? null) as never]));
    const rows =
      await admin`update admin.authority_orders set ${admin({ ...values, updated_by: req.staff!.id } as never)}, updated_at = now() where id = ${id}`;
    if (rows.count === 0) throw new AuthError(404, "not_found", "no such order");
    await auth.audit(req.staff!.id, "authority_order_updated", { id, changed, access }, req.ip);
    const [full] = await admin<Record<string, unknown>[]>`${select()} where o.id = ${id}`;
    return view(full!);
  });
}

/** The user numbers: the average of the last six months, on the page and as a CSV file. */
function registerRecipients(app: FastifyInstance, ctx: DsaContext) {
  const { sql, auth } = ctx;

  // ── User numbers (Art. 24(3)) ───────────────────────────────────────────

  async function recipients(now = new Date()) {
    const [ready] = await sql<{ ok: boolean }[]>`select to_regclass('public.dsa_recipient_months') is not null as ok`;
    if (!ready?.ok)
      throw new AuthError(
        409,
        "portal_without_user_numbers",
        "the portal doesn't count the DSA's recipients yet (its migration 0379)",
      );
    const rows = await sql<
      { month: string; recipients: number; outsideEu: number; unknown: number; excluded: number; computedAt: Date }[]
    >`
      select to_char(month, 'YYYY-MM-DD') as month, recipients, outside_eu, unknown, excluded, computed_at
      from dsa_recipient_months order by month desc limit 25`;
    const months: RecipientMonth[] = rows.map((r) => ({
      ...r,
      inEu: r.recipients - r.outsideEu,
      computedAt: r.computedAt.toISOString(),
    }));
    const window = lastSixMonths(now);
    const counted = months.filter((m) => window.includes(m.month)).reverse();
    const avg = (f: (m: RecipientMonth) => number) =>
      counted.length ? Math.round(counted.reduce((s, m) => s + f(m), 0) / counted.length) : null;
    // The first month counted started with the portal's count, part of the way through.
    const first = months.length ? months[months.length - 1]!.month : null;
    return {
      months,
      window,
      counted: counted.map((m) => m.month),
      missing: window.filter((m) => !counted.some((c) => c.month === m)),
      averageInEu: avg((m) => m.inEu),
      averageKnownInEu: avg((m) => m.inEu - m.unknown),
      firstMonth: first,
      method: RECIPIENT_METHOD,
    };
  }

  app.get("/api/dsa/recipients", { preHandler: guard("dsaRecipients", "read") }, () => recipients());

  app.get("/api/dsa/recipients.csv", { preHandler: guard("dsaRecipients", "read") }, async (req, reply) => {
    const r = await recipients();
    const lines = [
      ...r.method.map((m) => `# ${m}`),
      `# Average monthly active recipients in the EU (${r.window[0]} to ${r.window[r.window.length - 1]}): ${r.averageInEu ?? "not counted yet"}; months counted: ${r.counted.length} of 6`,
      "month;recipients_in_eu;of_which_country_unknown;outside_eu;all_recipients;left_out",
      ...r.months.map((m) => [m.month.slice(0, 7), m.inEu, m.unknown, m.outsideEu, m.recipients, m.excluded].join(";")),
    ];
    await auth.audit(
      req.staff!.id,
      "dsa_recipients_exported",
      { averageInEu: r.averageInEu, months: r.counted.length },
      req.ip,
    );
    return reply
      .header("content-type", "text/csv; charset=utf-8")
      .header("content-disposition", `attachment; filename="dsa-recipients-${companyDay()}.csv"`)
      .header("cache-control", "no-store")
      .send(`﻿${lines.join("\n")}\n`);
  });
}

/** The console's routes for the platform's DSA duties: authority orders and user numbers. */
export function dsaRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = dsaContext(db, config);
  registerOrders(app, ctx);
  registerRecipients(app, ctx);
}
