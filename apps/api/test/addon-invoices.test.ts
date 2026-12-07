// Invoices for add-ons asked for, and the lab nodes organisations ordered (the portal's ADR 0413 and
// 0415), against a Stripe stand-in on a local server: nothing here reaches the real Stripe. First on a
// portal without these tables, then with its migrations 0441, 0443 and 0444 laid over the core schema
// (taken away again afterwards).
// The set-up (Stripe stand-in, app, helpers) is in addon-invoices-setup.ts; this file holds the cases.
import { readFile } from "node:fs/promises";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { sealSecret } from "../src/org-audit.js";
import { Auth, type Role } from "../src/auth.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";
import { regrant } from "./db.js";
import {
  app,
  asked,
  audit,
  config,
  consoleKey,
  db,
  invoices,
  items,
  LINES,
  requested,
  sql,
  STRIPE_KEY,
  useAddonInvoicesApp,
} from "./addon-invoices-setup.js";

// One counter for the helpers below and the cases, so every name stays unique.
let n = 0;

/** A step (the end of a path) the Stripe stand-in fails once, then clears. */
let failOnce: string | null = null;
/** Runs before the stand-in answers a call: what the portal does meanwhile. */
let onStep: ((method: string, path: string) => Promise<void>) | null = null;
useAddonInvoicesApp({
  get failOnce() {
    return failOnce;
  },
  set failOnce(step) {
    failOnce = step;
  },
  get onStep() {
    return onStep;
  },
});

/** A signed-in staff member with the given roles (two-step done) and request helpers carrying its cookie. */
async function member(roles: Role[]) {
  const email = `inv${++n}-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload, headers: { cookie, origin } }),
  };
}

/** An organisation with the person who manages its finances. */
async function organisation() {
  const slug = `inv-${++n}-${Date.now()}`;
  const [t] = await sql<
    { id: string }[]
  >`insert into tenants (slug, name) values (${slug}, ${`Invoice org ${n}`}) returning id`;
  const [u] = await sql<
    { id: string }[]
  >`insert into users (tenant_id, email, name, roles) values (${t!.id}, ${`finance@${slug}.test`}, 'Fin Ance', '{global_admin}') returning id`;
  return { id: t!.id, slug, user: u!.id };
}

describe("add-on invoices and ordered lab nodes", () => {
  it("are hidden or refused on a portal without them", async () => {
    const admin = await member(["admin"]);
    expect((await admin.get("/api/finance/addon-requests")).json()).toEqual({
      available: false,
      requests: [],
      invoices: [],
    });
    expect((await admin.get("/api/lab/ordered-nodes")).json()).toEqual({ available: false, requested: [], ended: [] });
    expect(
      (
        await admin.post("/api/finance/addon-requests/00000000-0000-4000-8000-000000000000/invoice", { lines: LINES })
      ).json().error,
    ).toBe("portal_outdated");
  });

  describe("on a portal that keeps them", () => {
    beforeAll(async () => {
      for (const f of ["portal-addons-schema.sql", "portal-subscription-addons-schema.sql"])
        await sql.unsafe(await readFile(new URL(`./${f}`, import.meta.url), "utf8"));
      await regrant(sql);
    });

    it("sends a request its invoice from the platform's Stripe: net lines, 14 days, tax as set, one key per step, and the order is done", async () => {
      const admin = await member(["admin"]);
      const org = await organisation();
      const id = await requested(org);
      const list = (await admin.get("/api/finance/addon-requests")).json();
      expect(list.requests.find((r: { id: string }) => r.id === id)).toMatchObject({
        addon: "consulting_hour",
        quantity: 6,
        unitCents: 15000,
        organisation: { id: org.id },
        started: null,
      });

      expect((await admin.post(`/api/finance/addon-requests/${id}/invoice`, { lines: LINES })).json().error).toBe(
        "stripe_not_configured",
      );
      await sql`insert into platform_stripe (id, secret_key, webhook_secret, key_hint, livemode, automatic_tax)
        values (true, ${sealSecret(consoleKey, STRIPE_KEY)}, ${sealSecret(consoleKey, "whsec_addons0123456789")}, 'sk_test_…cdef', false, true)`;

      const sent = await admin.post(`/api/finance/addon-requests/${id}/invoice`, {
        lines: [...LINES, { description: "Travel", quantity: 1, unitCents: 0 }],
      });
      expect(sent.json().error).toBe("validation_failed");
      // At most what Stripe takes for an amount, per line and in all.
      expect(
        (
          await admin.post(`/api/finance/addon-requests/${id}/invoice`, {
            lines: [{ description: "Too much", quantity: 1, unitCents: 100_000_000 }],
          })
        ).json().error,
      ).toBe("validation_failed");
      expect(
        (
          await admin.post(`/api/finance/addon-requests/${id}/invoice`, {
            lines: [{ description: "Too much", quantity: 2, unitCents: 60_000_000 }],
          })
        ).json().error,
      ).toBe("validation_failed");
      const ok = await admin.post(`/api/finance/addon-requests/${id}/invoice`, {
        lines: [...LINES, { description: "Workshop material", quantity: 2, unitCents: 1500 }],
      });
      expect(ok.statusCode, ok.body).toBe(200);
      expect(ok.json().invoice).toMatchObject({
        orderId: id,
        amountCents: 93000,
        currency: "eur",
        number: expect.stringMatching(/^AC-in_/),
        hostedUrl: expect.stringMatching(/^https:\/\/invoice\.stripe\.test\//),
        state: "sent",
        live: false,
      });

      // No customer known: one for who asked, with the organisation's name.
      expect(asked.map((a) => `${a.method} ${a.path.replace(/in_\d+/, "in_x")}`)).toEqual([
        "POST /v1/customers",
        "POST /v1/invoices",
        "POST /v1/invoiceitems",
        "POST /v1/invoiceitems",
        "POST /v1/invoices/in_x/finalize",
        "POST /v1/invoices/in_x/send",
      ]);
      expect(Object.fromEntries(asked[0]!.body)).toMatchObject({
        name: expect.stringMatching(/^Invoice org/),
        email: `finance@${org.slug}.test`,
        "metadata[academy_addon_order]": id,
        "metadata[tenant_id]": org.id,
      });
      expect(Object.fromEntries(asked[1]!.body)).toMatchObject({
        collection_method: "send_invoice",
        days_until_due: "14",
        currency: "eur",
        "automatic_tax[enabled]": "true",
        pending_invoice_items_behavior: "exclude",
        "metadata[academy_addon_order]": id,
      });
      expect(Object.fromEntries(asked[2]!.body)).toMatchObject({
        description: "Consulting, rollout planning",
        quantity: "6",
        unit_amount: "15000",
        tax_behavior: "exclusive",
        "metadata[academy_addon_order]": id,
      });
      const keys = asked.map((a) => String(a.headers["idempotency-key"]));
      expect(new Set(keys).size).toBe(6);
      expect(keys.every((k) => k.startsWith(`academy-addon-${id}-`))).toBe(true);

      const [o] = await sql<
        { status: string; amountCents: number; customerId: string }[]
      >`select status, amount_cents, customer_id from organisation_addon_orders where id = ${id}`;
      expect(o).toEqual({ status: "fulfilled", amountCents: 93000, customerId: expect.stringMatching(/^cus_/) });
      expect(await audit("addon_invoice_sent")).toMatchObject({
        order: id,
        tenantId: org.id,
        amountCents: 93000,
        lines: 2,
      });
      const [entry] = await sql<
        { action: string }[]
      >`select action from audit_log where tenant_id = ${org.id} order by seq desc limit 1`;
      expect(entry!.action).toBe("operator.addon_invoice_sent");
      expect((await admin.post(`/api/finance/addon-requests/${id}/invoice`, { lines: LINES })).json().error).toBe(
        "invoice_already_sent",
      );

      // Its status, read from Stripe on demand.
      const invoice = [...invoices.values()].find(
        (i) => (i.metadata as Record<string, string>).academy_addon_order === id,
      )!;
      invoice.status = "paid";
      const status = await admin.get(`/api/finance/addon-invoices/${id}`);
      expect(status.json()).toMatchObject({
        invoice: { stripeStatus: "paid", checkedAt: expect.any(String) },
        amountDueCents: 90000,
      });
      const after = (await admin.get("/api/finance/addon-requests")).json();
      expect(after.requests.some((r: { id: string }) => r.id === id)).toBe(false);
      expect(after.invoices.find((i: { orderId: string }) => i.orderId === id)).toMatchObject({
        stripeStatus: "paid",
        organisation: { id: org.id },
      });
    }, 60_000);

    it("goes on where a send broke off, with the organisation's known customer, and keeps the lines Stripe has", async () => {
      const admin = await member(["admin"]);
      const org = await organisation();
      await sql`insert into organisation_subscriptions (tenant_id, plan, interval, amount_cents, currency, status, extra_packs, customer_id)
        values (${org.id}, 'enterprise', 'year', 249000, 'eur', 'active', 0, 'cus_known')`;
      const id = await requested(org, "subject_review_hour", 3);
      failOnce = "/finalize";
      const broke = await admin.post(`/api/finance/addon-requests/${id}/invoice`, {
        lines: [{ description: "Subject review", quantity: 3, unitCents: 9000 }],
      });
      expect(broke.json()).toMatchObject({ error: "stripe_failed" });
      expect(await audit("addon_invoice_failed")).toMatchObject({ order: id });
      expect(
        (await sql<{ status: string }[]>`select status from organisation_addon_orders where id = ${id}`)[0]!.status,
      ).toBe("requested");
      expect(asked.some((a) => a.path === "/v1/customers")).toBe(false);
      expect(Object.fromEntries(asked.find((a) => a.path === "/v1/invoices")!.body).customer).toBe("cus_known");

      const waiting = (await admin.get("/api/finance/addon-requests"))
        .json()
        .requests.find((r: { id: string }) => r.id === id);
      expect(waiting.started).toEqual({
        lines: [{ description: "Subject review", quantity: 3, unitCents: 9000 }],
        invoiceMade: true,
      });
      expect(
        (
          await admin.post(`/api/finance/addon-requests/${id}/invoice`, {
            lines: [{ description: "Subject review", quantity: 4, unitCents: 9000 }],
          })
        ).json().error,
      ).toBe("invoice_lines_fixed");
      asked.length = 0;
      const done = await admin.post(`/api/finance/addon-requests/${id}/invoice`, {
        lines: [{ description: "Subject review", quantity: 3, unitCents: 9000 }],
      });
      expect(done.statusCode, done.body).toBe(200);
      // No second invoice: the one Stripe has is finished, and its line isn't added again, also when
      // Stripe has long forgotten the idempotency key: the draft's lines are read.
      expect(asked.filter((a) => a.path === "/v1/invoices")).toHaveLength(0);
      expect(asked.filter((a) => a.method === "POST" && a.path === "/v1/invoiceitems")).toHaveLength(0);
      const invoiceId = String(done.json().invoice.invoiceId);
      expect(items.get(invoiceId)).toHaveLength(1);
      expect(items.get(invoiceId)![0]!.metadata).toMatchObject({ academy_addon_line: "0" });
      expect(done.json().invoice).toMatchObject({ amountCents: 27000, state: "sent" });
    }, 60_000);

    it("broken off after Stripe finalized the invoice, only sends it", async () => {
      const admin = await member(["admin"]);
      const org = await organisation();
      const id = await requested(org, "subject_review_hour", 2);
      const lines = [{ description: "Subject review", quantity: 2, unitCents: 9000 }];
      failOnce = "/send";
      expect((await admin.post(`/api/finance/addon-requests/${id}/invoice`, { lines })).json()).toMatchObject({
        error: "stripe_failed",
      });
      asked.length = 0;
      const done = await admin.post(`/api/finance/addon-requests/${id}/invoice`, { lines });
      expect(done.statusCode, done.body).toBe(200);
      expect(asked.map((a) => `${a.method} ${a.path.replace(/in_\d+/, "in_x")}`)).toEqual([
        "GET /v1/invoices/in_x",
        "POST /v1/invoices/in_x/send",
      ]);
      expect(items.get(String(done.json().invoice.invoiceId))).toHaveLength(1);
      expect(done.json().invoice).toMatchObject({
        amountCents: 18000,
        state: "sent",
        number: expect.stringMatching(/^AC-in_/),
      });
    }, 60_000);

    describe("when the portal changes the order meanwhile", () => {
      afterEach(() => {
        onStep = null;
      });
      const statusOf = async (id: string) =>
        (await sql<{ status: string }[]>`select status from organisation_addon_orders where id = ${id}`)[0]!.status;
      const lines = [{ description: "Subject review", quantity: 1, unitCents: 9000 }];

      it("a change while Stripe finalizes waits for the order to be fulfilled, then finds it done", async () => {
        const admin = await member(["admin"]);
        const id = await requested(await organisation(), "subject_review_hour", 1);
        let change: Promise<number> | null = null;
        onStep = async (method, path) => {
          if (method !== "POST" || !path.endsWith("/finalize")) return;
          // The portal's withdrawal, as a conditional update on the order: it has to wait for the console's lock.
          change =
            sql`update organisation_addon_orders set status = 'expired' where id = ${id} and status = 'requested' returning id`.then(
              (r) => r.length,
            );
          await new Promise((done) => setTimeout(done, 300));
        };
        const done = await admin.post(`/api/finance/addon-requests/${id}/invoice`, { lines });
        expect(done.statusCode, done.body).toBe(200);
        expect(done.json().invoice).toMatchObject({ state: "sent" });
        expect(change).not.toBeNull();
        expect(await change).toBe(0);
        expect(await statusOf(id)).toBe("fulfilled");
      }, 60_000);

      it("a change that came first: the draft stays a draft, nothing is finalized or sent", async () => {
        const admin = await member(["admin"]);
        const id = await requested(await organisation(), "subject_review_hour", 1);
        onStep = async (method, path) => {
          if (method === "POST" && path === "/v1/invoiceitems")
            await sql`update organisation_addon_orders set status = 'expired' where id = ${id}`;
        };
        asked.length = 0;
        const r = await admin.post(`/api/finance/addon-requests/${id}/invoice`, { lines });
        expect(r.statusCode, r.body).toBe(409);
        expect(r.json()).toMatchObject({
          error: "addon_not_requested",
          message: expect.stringContaining("stays a draft"),
        });
        expect(asked.some((a) => a.path.endsWith("/finalize") || a.path.endsWith("/send"))).toBe(false);
        expect(await statusOf(id)).toBe("expired");
        const [row] = await db.admin<
          { state: string }[]
        >`select state from admin.addon_invoices where order_id = ${id}`;
        expect(row!.state).toBe("sending");
      }, 60_000);

      it("taken up again after Stripe finalized it, a changed order isn't sent: void it in Stripe", async () => {
        const admin = await member(["admin"]);
        const id = await requested(await organisation(), "subject_review_hour", 1);
        failOnce = "/send";
        expect((await admin.post(`/api/finance/addon-requests/${id}/invoice`, { lines })).json()).toMatchObject({
          error: "stripe_failed",
        });
        // The first try held the lock until it broke off: the order is still asked for, and the portal changes it now.
        expect(await statusOf(id)).toBe("requested");
        await sql`update organisation_addon_orders set status = 'expired' where id = ${id}`;
        asked.length = 0;
        // The request isn't waiting any more, so the console refuses it before Stripe is asked anything.
        const again = await admin.post(`/api/finance/addon-requests/${id}/invoice`, { lines });
        expect(again.statusCode).toBe(409);
        expect(again.json().error).toBe("addon_not_requested");
        expect(asked.some((a) => a.path.endsWith("/send"))).toBe(false);
      }, 60_000);
    });

    it("invoices only what was asked for and still waits, for those who act in finance", async () => {
      const admin = await member(["admin"]),
        auditor = await member(["auditor"]),
        support = await member(["support"]);
      const org = await organisation();
      const [paid] = await sql<
        { id: string }[]
      >`insert into organisation_addon_orders (tenant_id, addon, quantity, amount_cents, status) values (${org.id}, 'factory_runs_25', 1, 5900, 'paid') returning id`;
      expect((await admin.post(`/api/finance/addon-requests/${paid!.id}/invoice`, { lines: LINES })).json().error).toBe(
        "addon_not_requested",
      );
      expect(
        (await admin.post("/api/finance/addon-requests/00000000-0000-4000-8000-000000000000/invoice", { lines: LINES }))
          .statusCode,
      ).toBe(404);
      const id = await requested(org);
      expect((await auditor.get("/api/finance/addon-requests")).statusCode).toBe(200);
      expect((await auditor.post(`/api/finance/addon-requests/${id}/invoice`, { lines: LINES })).statusCode).toBe(403);
      expect((await support.get("/api/finance/addon-requests")).statusCode).toBe(403);
    }, 60_000);

    it("lists lab nodes waiting for their server, and ended ones whose server is still there", async () => {
      const admin = await member(["admin"]);
      const org = await organisation();
      const [sub] = await sql<
        { id: string }[]
      >`insert into organisation_subscriptions (tenant_id, plan, interval, amount_cents, currency, status, extra_packs)
        values (${org.id}, 'business', 'month', 69900, 'eur', 'active', 0) returning id`;
      const node = async (status: string) =>
        (
          await sql<
            { id: string }[]
          >`insert into lab_nodes (name, token_hash, tenant_id, status) values (${`node-${++n}-${Date.now()}`}, ${`h${n}`}, ${org.id}, ${status}) returning id`
        )[0]!.id;
      const [ticket] = await sql<
        { id: string }[]
      >`insert into support_tickets (tenant_id, reporter_user_id, queue, subject, category)
        values (${org.id}, ${org.user}, 'platform', 'Own lab node', 'billing') returning id`;
      const add = async (status: string, extra: { node?: string; endedDaysAgo?: number } = {}) =>
        (
          await sql<{ id: string }[]>`
        insert into organisation_subscription_addons (tenant_id, subscription_id, addon, status, unit_cents, interval, lab_node_id, ticket_id, ended_at)
        values (${org.id}, ${sub!.id}, 'lab_node', ${status}, 24900, 'month', ${extra.node ?? null}, ${ticket!.id},
          ${extra.endedDaysAgo === undefined ? null : sql`now() - make_interval(days => ${extra.endedDaysAgo})`}) returning id`
        )[0]!.id;
      const waiting = await add("requested");
      const drain = await add("ended", { node: await node("active"), endedDaysAgo: 3 });
      await add("ended", { node: await node("removed"), endedDaysAgo: 3 });
      await add("ended", { node: await node("draining"), endedDaysAgo: 90 });
      await add("active", { node: await node("active") });
      const r = (await admin.get("/api/lab/ordered-nodes")).json();
      const mine = (rows: { organisation: { id: string } | null }[]) =>
        rows.filter((x) => x.organisation?.id === org.id);
      expect(mine(r.requested)).toEqual([
        expect.objectContaining({ id: waiting, unitCents: 24900, interval: "month", currency: "eur", node: null }),
      ]);
      expect(mine(r.ended)).toEqual([
        expect.objectContaining({
          id: drain,
          node: expect.objectContaining({ status: "active" }),
          endedAt: expect.any(String),
        }),
      ]);
      expect(mine(r.requested)[0]).toMatchObject({ ticket: { id: ticket!.id, number: expect.any(String) } });
      // None given by hand yet: the organisation isn't in that list.
      expect(r.given.filter((g: { organisation: { id: string } }) => g.organisation.id === org.id)).toEqual([]);
    }, 60_000);

    it("lists lab nodes given with a plan set by hand, with what still needs a server", async () => {
      const admin = await member(["admin"]);
      const org = await organisation();
      const other = await organisation();
      const ended = await organisation();
      const givenOf = async (id: string) =>
        ((await admin.get("/api/lab/ordered-nodes")).json().given as { organisation: { id: string } }[]).filter(
          (g) => g.organisation.id === id,
        );
      const plan = (
        tenant: string,
        addons: object,
        until: string | null = null,
      ) => sql`insert into organisation_plans (tenant_id, plan, extra_packs, until, note, addons)
        values (${tenant}, 'business', 0, ${until}, 'contract', ${sql.json(addons as never)}) on conflict (tenant_id) do update set addons = excluded.addons, until = excluded.until`;
      await plan(org.id, { lab_node: 2, storage_100gb: 1 });
      await plan(other.id, { storage_100gb: 3 });
      await plan(ended.id, { lab_node: 1 }, "2020-01-01");
      expect(await givenOf(org.id)).toEqual([
        {
          organisation: { id: org.id, name: expect.any(String) },
          plan: "business",
          until: null,
          quantity: 2,
          bought: 0,
          poolNodes: 0,
          missing: 2,
        },
      ]);
      expect(await givenOf(other.id)).toEqual([]);
      expect(await givenOf(ended.id)).toEqual([]);
      // One server in the organisation's pool: one still missing; a removed one doesn't count.
      await sql`insert into lab_nodes (name, token_hash, tenant_id, status) values (${`given-${++n}`}, ${`g${n}`}, ${org.id}, 'active'), (${`given-${++n}`}, ${`g${n}`}, ${org.id}, 'removed')`;
      expect((await givenOf(org.id))[0]).toMatchObject({ quantity: 2, poolNodes: 1, missing: 1 });
      // A bought node running in the pool needs its own server on top.
      const [sub] = await sql<
        { id: string }[]
      >`insert into organisation_subscriptions (tenant_id, plan, interval, amount_cents, currency, status, extra_packs)
        values (${org.id}, 'business', 'month', 69900, 'eur', 'active', 0) returning id`;
      const [bought] = await sql<
        { id: string }[]
      >`insert into lab_nodes (name, token_hash, tenant_id, status) values (${`given-${++n}`}, ${`g${n}`}, ${org.id}, 'active') returning id`;
      await sql`insert into organisation_subscription_addons (tenant_id, subscription_id, addon, status, unit_cents, interval, lab_node_id)
        values (${org.id}, ${sub!.id}, 'lab_node', 'active', 24900, 'month', ${bought!.id})`;
      expect((await givenOf(org.id))[0]).toMatchObject({ quantity: 2, bought: 1, poolNodes: 2, missing: 1 });
      await sql`insert into lab_nodes (name, token_hash, tenant_id, status) values (${`given-${++n}`}, ${`g${n}`}, ${org.id}, 'draining')`;
      expect((await givenOf(org.id))[0]).toMatchObject({ poolNodes: 3, missing: 0 });
      // The operations team reads it; support doesn't.
      expect((await (await member(["support"])).get("/api/lab/ordered-nodes")).statusCode).toBe(403);
    }, 60_000);
  });
});
