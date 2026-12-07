// The set-up of finance.test.ts and finance-prices.test.ts: the console app (and one without the console key)
// on the test database with the portal's seed rows, a local stand-in for Stripe, Mollie, Mangopay, Adyen and
// Viva, the provider credentials, the price tables and the helper that makes staff. Its own file so the test files
// hold only the cases (under the 500-line limit). The bindings below are live: each test file calls
// useFinanceApp() once at its top, and the hooks fill them before the first case runs.
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

/** The console key the app seals with; the cases open sealed rows with it. */
export const consoleKey = Buffer.alloc(32, 9);
/** The portal's public address, where the providers' webhooks point. */
export const PORTAL = "https://api.academy.test";
let config: ReturnType<typeof loadConfig>;
/** The superuser's connection to the test database (set by useFinanceApp's beforeAll). */
export let sql: Sql;
/** The console's own connections (the cases read its audit through db.admin). */
export let db: Db;
let end: () => Promise<void>;
let app: FastifyInstance;
let keyless: FastifyInstance;
let n = 0;

/** Stripe's secret key that the fake Stripe accepts. */
export const STRIPE_KEY = "sk_test_good0123456789abcdef";
/** Stripe's webhook signing secret the console seals. */
export const WHSEC = "whsec_good0123456789abcdef";
/** Mollie's API key that the fake Mollie accepts. */
export const MOLLIE_KEY = "test_good0123456789abcdefghij";
/** Mollie's OAuth app: its client id and secret. */
export const MOLLIE_APP = { clientId: "app_good01234567", clientSecret: "mollie-app-secret-0123456789" };
/** Mangopay's client id and key that the fake accepts. */
export const MANGOPAY = { clientId: "academy-platform", apiKey: "mangopay-good-key-0123456789" };
/** Adyen's three keys that the fake Adyen accepts. */
export const ADYEN = {
  checkoutKey: "adyen-checkout-key-0123456789",
  platformKey: "adyen-platform-key-0123456789",
  lemKey: "adyen-lem-key-0123456789abcd",
};
/** Viva's ISV (reseller) credentials that the fake accepts. */
export const VIVA_ISV = {
  clientId: "viva-isv-client",
  clientSecret: "viva-isv-secret-0123",
  resellerId: "viva-reseller",
  resellerKey: "viva-reseller-key-0123",
};
/** Viva's marketplace account credentials that the fake accepts. */
export const VIVA_MARKET = {
  merchantId: "6c1a7a9e-1d5e-4d2a-9b4e-3f2b1a0c9d8e",
  apiKey: "viva-market-api-key",
  clientId: "viva-market-client",
  clientSecret: "viva-market-secret-0123",
  sourceCode: "1234",
};

/** Stripe, Mollie, Mangopay, Adyen and Viva on a local server, as their APIs answer: one set of credentials each that they accept. */
let fake: Server;
/** Every request the fake providers got (emptied before each case). */
export const asked: { method: string; path: string; search: string; headers: IncomingHttpHeaders; body: string }[] = [];
const basicOf = (h: IncomingHttpHeaders) =>
  Buffer.from(String(h.authorization ?? "").replace(/^Basic /, ""), "base64").toString();

/**
 * Registers the files' hooks: the fake providers, the database with its seed rows, the two apps, and before
 * each case no provider connected and no request recorded. `taxReady` says whether the fake Stripe has Stripe
 * Tax set up; finance.test.ts passes its own switch, which its Stripe case turns off and on again.
 */
export function useFinanceApp(taxReady: () => boolean = () => true): void {
  beforeAll(async () => {
    fake = createServer((req, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => {
        const url = new URL(req.url!, "http://local");
        const p = url.pathname;
        asked.push({ method: req.method!, path: p, search: url.search, headers: req.headers, body });
        const json = (status: number, value: unknown) =>
          res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
        const bearer = String(req.headers.authorization ?? "").replace(/^Bearer /, "");
        // Stripe
        if (p.startsWith("/v1/")) {
          // Stripe echoes part of a wrong key; here all of it, so the console must keep it out.
          if (bearer !== STRIPE_KEY) return json(401, { error: { message: `Invalid API Key provided: ${bearer}` } });
          if (p === "/v1/account")
            return json(200, { id: "acct_1", settings: { dashboard: { display_name: "Academy Ltd" } } });
          if (p === "/v1/tax/settings")
            return json(
              200,
              taxReady()
                ? { object: "tax.settings", status: "active", status_details: { active: {} } }
                : {
                    object: "tax.settings",
                    status: "pending",
                    status_details: { pending: { missing_fields: ["head_office"] } },
                  },
            );
          if (p === "/v1/webhook_endpoints" && req.method === "GET")
            return json(200, {
              data: [
                {
                  id: "we_1",
                  url: `${PORTAL}/v1/payments/stripe/webhook`,
                  status: "enabled",
                  enabled_events: ["invoice.paid"],
                },
              ],
            });
          if (p === "/v1/webhook_endpoints/we_1") return json(200, { id: "we_1" });
          if (p === "/v1/invoices")
            return json(200, {
              data:
                url.searchParams.get("status") === "paid"
                  ? [
                      {
                        id: "in_1",
                        subscription: null,
                        amount_paid: 2490,
                        currency: "eur",
                        livemode: false,
                        created: 1_790_000_000,
                      },
                    ]
                  : [],
              has_more: false,
            });
          if (p === "/v1/checkout/sessions")
            return json(200, {
              data: [
                {
                  id: "cs_1",
                  mode: "payment",
                  payment_status: "paid",
                  amount_total: 1690,
                  total_details: { amount_tax: 293 },
                  currency: "eur",
                  customer_details: { email: "buyer@example.test", name: "Buyer" },
                  payment_intent: "pi_1",
                  created: 1_790_000_000,
                  metadata: {},
                },
              ],
              has_more: false,
            });
          if (p === "/v1/charges")
            return json(200, { data: [{ id: "ch_1", payment_intent: "pi_1", amount_refunded: 500 }], has_more: false });
          return json(404, {});
        }
        // Mollie
        if (p === "/v2/organizations/me")
          return bearer === MOLLIE_KEY
            ? json(200, { id: "org_1", name: "Academy" })
            : json(401, { detail: "Missing authentication, or failed to authenticate" });
        // Mangopay
        if (p === "/v2.01/oauth/token")
          return basicOf(req.headers) === `${MANGOPAY.clientId}:${MANGOPAY.apiKey}`
            ? json(200, { access_token: "mp-token", expires_in: 1200 })
            : json(400, { error: "invalid_client" });
        if (p.startsWith(`/v2.01/${MANGOPAY.clientId}/hooks`)) {
          if (bearer !== "mp-token") return json(401, {});
          if (req.method === "GET")
            return json(200, [
              {
                Id: "h1",
                EventType: "PAYIN_NORMAL_SUCCEEDED",
                Url: "https://old.example/hook",
                Status: "ENABLED",
                Validity: "VALID",
              },
            ]);
          if (req.method === "POST")
            return json(200, { Id: `h-${(JSON.parse(body) as { EventType: string }).EventType}` });
          return json(200, {});
        }
        // Adyen
        if (p === "/checkout/v71/paymentMethods")
          return req.headers["x-api-key"] === ADYEN.checkoutKey
            ? json(200, { paymentMethods: [] })
            : json(401, { message: "HTTP Status Response - Unauthorized" });
        if (p.startsWith("/bcl/v2/balancePlatforms/"))
          return req.headers["x-api-key"] === ADYEN.platformKey
            ? json(200, { id: "BP1" })
            : json(403, { title: "Forbidden" });
        if (p.startsWith("/lem/v3/legalEntities/"))
          return req.headers["x-api-key"] === ADYEN.lemKey
            ? json(404, { title: "Not found" })
            : json(401, { title: "Unauthorized" });
        // Viva
        if (p === "/connect/token") {
          const pair = basicOf(req.headers);
          return pair === `${VIVA_ISV.clientId}:${VIVA_ISV.clientSecret}` ||
            pair === `${VIVA_MARKET.clientId}:${VIVA_MARKET.clientSecret}`
            ? json(200, { access_token: "viva-token", expires_in: 3600 })
            : json(400, { error: "invalid_client" });
        }
        if (p === "/api/messages/config/token")
          return basicOf(req.headers) === `${VIVA_MARKET.merchantId}:${VIVA_MARKET.apiKey}`
            ? json(200, { Key: "webhook-key" })
            : json(401, {});
        if (p === "/isv/v1/webhooks") return bearer === "viva-token" ? json(200, {}) : json(401, {});
        json(404, {});
      });
    });
    await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
    const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    config = {
      ...loadConfig(),
      logLevel: "silent" as const,
      consoleKey,
      portalApiUrl: PORTAL,
      payments: { stripeUrl: base, mollieUrl: base, mangopayUrl: base, adyenUrl: base, vivaUrl: base },
    };
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    // The core schema comes without the portal's seed rows; these are the ones the portal's migrations make.
    for (const [key, position] of [
      ["free", 1],
      ["pro", 2],
      ["business", 3],
      ["enterprise", 4],
    ] as const) {
      await sql`insert into pricing_plans (key, position, monthly_cents, learners) values (${key}, ${position}, 0, 0) on conflict do nothing`;
    }
    await sql`insert into pricing_costs (id, costs) values (true, ${sql.json(COSTS)}) on conflict do nothing`;
    await sql`insert into premium_settings (id, month_cents, year_cents) values (true, 0, 0) on conflict do nothing`;
    await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
    await sql`insert into platform_stripe_state (id) values (true) on conflict do nothing`;
    await sql`insert into platform_marketplace (id) values (true) on conflict do nothing`.catch(() => {});
    app = await buildApp(config, db);
    keyless = await buildApp({ ...config, consoleKey: null }, db);
  });
  afterAll(async () => {
    await app.close();
    await keyless.close();
    await end();
    await new Promise((done) => fake.close(done));
  });
  beforeEach(async () => {
    for (const table of ["platform_stripe", "platform_mollie", "platform_mangopay", "platform_adyen", "platform_viva"])
      await sql`delete from ${sql(table)}`;
    asked.length = 0;
  });
}

/** The public distribution's zero cost settings; the price cases compare against them. */
export const COSTS = {
  aiInputPerMillion: 0,
  aiOutputPerMillion: 0,
  requestInputTokens: 0,
  requestOutputTokens: 0,
  companionRequestsPerLearner: 0,
  learnerRequestsHeavy: 0,
  deeplPerMillionChars: 0,
  charsPerTranslation: 0,
  translationsPerLearner: 0,
  serverBase: 0,
  storagePerGb: 0,
  deliveryPerGb: 0,
  livePerHour: 0,
  knowledgePerPage: 0,
  supportPerHour: 0,
  paymentPercent: 0,
  paymentFixed: 0,
  vatPercent: 0,
  proFeaturesPerLearner: 0,
  proSupportPerLearner: 0,
  buffer: 0,
  targetMargin: 0,
};
/** A plan's quotas as the cases save and read them. */
export const QUOTAS = {
  knowledgeSources: 10,
  knowledgeDocuments: 10000,
  knowledgeMb: 10240,
  knowledgePages: 10000,
  mediaGb: 100,
  deliveryGb: 1000,
  liveHours: 500,
  liveRoomSize: 100,
  creativeRooms: 50,
  labPlaces: 25,
  labStorageGb: 50,
};

/** A signed-in staff member with the given roles (two-step done), with requests on the app and on the keyless one. */
export async function member(roles: Role[]) {
  const email = `fin${++n}-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const on = (to: FastifyInstance) => {
    const send =
      (method: "POST" | "PUT" | "DELETE") =>
      (url: string, payload: object = {}) =>
        to.inject({ method, url, payload, headers: { cookie, origin } });
    return {
      get: (url: string) => to.inject({ method: "GET", url, headers: { cookie } }),
      post: send("POST"),
      put: send("PUT"),
      del: send("DELETE"),
    };
  };
  return { ...on(app), keyless: on(keyless) };
}

/** The provider secrets found in the given text (the cases expect none). */
export const secretsIn = (text: string) =>
  [
    STRIPE_KEY,
    WHSEC,
    MOLLIE_KEY,
    MOLLIE_APP.clientSecret,
    MANGOPAY.apiKey,
    ...Object.values(ADYEN),
    VIVA_ISV.clientSecret,
    VIVA_ISV.resellerKey,
    VIVA_MARKET.apiKey,
    VIVA_MARKET.clientSecret,
  ].filter((s) => text.includes(s));

/** Every finance read: auditors may, support may not. */
export const READS = [
  "/api/finance/overview",
  "/api/finance/payments",
  "/api/finance/payments.csv",
  "/api/finance/customers",
  "/api/finance/languages",
  "/api/finance/stripe",
  "/api/finance/mollie",
  "/api/finance/mangopay",
  "/api/finance/adyen",
  "/api/finance/viva",
  "/api/vouchers",
  "/api/pricing",
  "/api/premium",
  "/api/premium/terminations",
  "/api/organisation-plans",
];
