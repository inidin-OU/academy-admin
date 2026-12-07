// The set-up of marketplace.test.ts and marketplace-books.test.ts: the console app on the test database, a local
// stand-in for Stripe's transfers, and the helpers that make staff, organisations, orders, balance entries and
// sellers as the portal has them. Its own file so the test files hold only the cases (under the 500-line limit).
// The bindings below are live: each test file calls useMarketplaceApp() once at its top, and the hooks fill them
// before the first case runs.
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { Auth, type Role } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";
import { sealSecret } from "../src/org-audit.js";
import { base32Decode, hotp, totpStep } from "../src/totp.js";

const consoleKey = Buffer.alloc(32, 9);
/** The portal's master key, which the console never holds (portal ADR 0442): only the portal's side of these tests uses it. */
const portalMasterKey = Buffer.alloc(32, 7);
/** Stripe's secret key that the fake Stripe accepts (and that no answer may show). */
export const STRIPE_KEY = "sk_test_market0123456789abcdef";
let config: ReturnType<typeof loadConfig>;
/** The superuser's connection to the test database (set by useMarketplaceApp's beforeAll). */
export let sql: Sql;
let db: Db;
let end: () => Promise<void>;
/** The console app on the test database (set by useMarketplaceApp's beforeAll). */
export let app: FastifyInstance;
let n = 0;

/** Stripe's transfers on a local server, as Stripe answers: one transfer per idempotency key; 7 € fail like an empty balance. */
let fake: Server;
/** The transfers the fake Stripe got, with their headers and form. */
export const transfers: { headers: IncomingHttpHeaders; form: URLSearchParams }[] = [];
const byKey = new Map<string, string>();

/**
 * Registers the files' hooks: the fake Stripe, the database with its seed rows and Stripe's keys, and the app.
 * `firstNumber` is where the helpers' counter starts: the parts write into one test database, so a later part
 * counts on from its own number and the names it makes ("Org 12", which the seller report's file is searched
 * by) never repeat those of an earlier part.
 */
export function useMarketplaceApp(firstNumber = 0): void {
  n = firstNumber;
  beforeAll(async () => {
    fake = createServer((req, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => {
        const json = (status: number, value: unknown) =>
          res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
        if (req.headers.authorization !== `Bearer ${STRIPE_KEY}`)
          return json(401, { error: { message: "Invalid API Key provided" } });
        if (req.method === "POST" && req.url === "/v1/transfers") {
          const form = new URLSearchParams(body);
          transfers.push({ headers: req.headers, form });
          if (form.get("amount") === "700")
            return json(402, { error: { message: "Insufficient funds in Stripe account" } });
          const key = String(req.headers["idempotency-key"]);
          if (!byKey.has(key)) byKey.set(key, `tr_${byKey.size + 1}`);
          return json(200, { id: byKey.get(key), object: "transfer" });
        }
        json(404, {});
      });
    });
    await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
    const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    const loaded = loadConfig();
    config = {
      ...loaded,
      logLevel: "silent" as const,
      consoleKey,
      mail: { ...loaded.mail, siteName: "Academy" },
      payments: { stripeUrl: base, mollieUrl: base, mangopayUrl: base, adyenUrl: base, vivaUrl: base },
    };
    ({ db, sql, end } = connect(config));
    await migrate(db.admin);
    // The core schema comes without the portal's seed rows; these are the ones the tests need.
    await sql`insert into organisation_kinds (kind, creatable, sort) values ('business', true, 1) on conflict do nothing`;
    await sql`insert into platform_marketplace (id) values (true) on conflict do nothing`;
    await sql`delete from platform_stripe`;
    await sql`insert into platform_stripe (id, secret_key, webhook_secret, key_hint, livemode) values (true, ${sealSecret(consoleKey, STRIPE_KEY)}, ${sealSecret(consoleKey, "whsec_market0123456789")}, 'sk_test_…cdef', false)`;
    app = await buildApp(config, db);
  });
  afterAll(async () => {
    await app.close();
    await end();
    await new Promise((done) => fake.close(done));
  });
}

/** A signed-in staff member with the given roles (two-step done) and request helpers carrying its cookie. */
export async function member(roles: Role[]) {
  const email = `mp${++n}-${Date.now()}@example.test`;
  const origin = config.origin;
  const { startPassword } = await new Auth(db.admin, config).createStaff(email, `Member ${n}`, roles);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers: { origin } });
  const login = (await post("/api/auth/login", { email, password: startPassword })).json();
  const pw = (await post("/api/auth/password", { ticket: login.ticket, password: "a long new passphrase" })).json();
  const done = await post("/api/auth/enroll", { ticket: pw.ticket, code: hotp(base32Decode(pw.secret), totpStep()) });
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  const send =
    (method: "POST" | "PUT" | "DELETE") =>
    (url: string, payload: object = {}) =>
      app.inject({ method, url, payload, headers: { cookie, origin } });
  return {
    get: (url: string) => app.inject({ method: "GET", url, headers: { cookie } }),
    post: send("POST"),
    put: send("PUT"),
    del: send("DELETE"),
  };
}

/** An organisation with an admin and a course, as the portal would have them. */
export async function organisation() {
  const slug = `mp-${++n}-${Date.now()}`;
  const [t] = await sql<
    { id: string }[]
  >`insert into tenants (slug, name) values (${slug}, ${`Org ${n}`}) returning id`;
  const [u] = await sql<
    { id: string }[]
  >`insert into users (tenant_id, email, name, roles) values (${t!.id}, ${`admin@${slug}.test`}, 'Ada Admin', '{org_admin}') returning id`;
  const [c] = await sql<
    { id: string }[]
  >`insert into courses (tenant_id, slug, title, created_by) values (${t!.id}, 'paid-course', 'Paid course', ${u!.id}) returning id`;
  return { id: t!.id, slug, name: `Org ${n}`, course: c!.id };
}

/** A paid marketplace order of the organisation's course. */
export async function order(org: { id: string; course: string }, amountCents: number, saleModel: "agency" | "resale") {
  const [o] = await sql<
    { id: string }[]
  >`insert into orders (tenant_id, course_id, amount_cents, currency, status, stripe_account, sale_model)
    values (${org.id}, ${org.course}, ${amountCents}, 'eur', 'paid', 'platform', ${saleModel}) returning id`;
  return o!.id;
}

/** A movement in the organisation's balance, with the portal's numbers. */
export async function entry(
  tenantId: string,
  e: {
    kind: string;
    orderId?: string;
    gross?: number;
    tax?: number;
    net?: number;
    commission?: number;
    share: number;
    occurredAt?: Date;
  },
) {
  await sql`insert into marketplace_entries (tenant_id, order_id, kind, source_id, gross_cents, tax_cents, net_cents, commission_cents, share_cents, currency, available_at, occurred_at)
    values (${tenantId}, ${e.orderId ?? null}, ${e.kind}, ${`test:${randomBytes(8).toString("hex")}`}, ${e.gross ?? 0}, ${e.tax ?? 0}, ${e.net ?? 0}, ${e.commission ?? 0}, ${e.share},
            'eur', now() - interval '1 minute', ${e.occurredAt ?? new Date(Date.now() - 60_000)})`;
}

/** AES-256-GCM iv | tag | ciphertext, as the portal's crypto/kms.ts seals. */
function seal(key: Buffer, plain: Buffer, aad: string): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
const dataKeys = new Map<string, { id: string; key: Buffer }>();
/** A seller's field sealed as the portal's Keyring seals it: the organisation's data key, wrapped with the master key (AAD dek:<tenant>). */
export async function sealed(
  tenantId: string,
  field: string,
  value: string,
  provider: "platform" | "external" = "platform",
) {
  let k = dataKeys.get(tenantId);
  if (!k) {
    const key = randomBytes(32);
    const [row] = await sql<
      { id: string }[]
    >`insert into tenant_keys (tenant_id, version, provider, external_url, wrapped_key)
      values (${tenantId}, 1, ${provider}, ${provider === "external" ? "https://kms.example.test" : null}, ${seal(portalMasterKey, key, `dek:${tenantId}`)}) returning id`;
    k = { id: row!.id, key };
    dataKeys.set(tenantId, k);
  }
  return `enc:v1:${k.id}:${seal(k.key, Buffer.from(value, "utf8"), `${tenantId}:${field}`).toString("base64")}`;
}

/** A seller as the portal saves one: its fields under the organisation's data key, and the console's copy under the console's key (portal ADR 0442). */
export async function seller(
  tenantId: string,
  s: {
    legalName?: string;
    iban?: string;
    taxNumber?: string;
    country?: string;
    addressLine1?: string;
    postalCode?: string;
    city?: string;
    agreed?: boolean;
  },
) {
  await sql`insert into marketplace_sellers (tenant_id, legal_name, country, address_line1, postal_code, city, iban, iban_hint, iban_platform, tax_number, tax_number_hint, tax_number_platform, self_billing_agreed_at)
    values (${tenantId}, ${s.legalName ?? null}, ${s.country ?? null}, ${s.addressLine1 ?? null}, ${s.postalCode ?? null}, ${s.city ?? null},
            ${s.iban ? await sealed(tenantId, "marketplace_sellers.iban", s.iban) : null}, ${s.iban ? `…${s.iban.slice(-4)}` : null}, ${s.iban ? sealSecret(consoleKey, s.iban) : null},
            ${s.taxNumber ? await sealed(tenantId, "marketplace_sellers.tax_number", s.taxNumber) : null}, ${s.taxNumber ? `…${s.taxNumber.slice(-4)}` : null}, ${s.taxNumber ? sealSecret(consoleKey, s.taxNumber) : null},
            ${s.agreed ? new Date() : null})`;
}

/** The portal's own check of an organisation's audit trail (its compliance/audit.ts), rewritten here. */
export async function chainValid(tenantId: string) {
  const canonical = (v: unknown): string =>
    Array.isArray(v)
      ? `[${v.map(canonical).join(",")}]`
      : v && typeof v === "object"
        ? `{${Object.keys(v)
            .sort()
            .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
            .join(",")}}`
        : JSON.stringify(v);
  const rows = await sql<
    {
      seq: string;
      actorId: string | null;
      action: string;
      target: string | null;
      details: unknown;
      createdAt: Date;
      prevHash: string;
      hash: string;
    }[]
  >`
    select seq, actor_id, action, target, details, created_at, prev_hash, hash from audit_log where tenant_id = ${tenantId} order by seq`;
  let prev = "0".repeat(64);
  for (const [i, r] of rows.entries()) {
    const body = canonical({
      tenantId,
      seq: Number(r.seq),
      actorId: r.actorId,
      action: r.action,
      target: r.target,
      details: r.details,
      createdAt: r.createdAt.toISOString(),
      prevHash: r.prevHash,
    });
    if (Number(r.seq) !== i + 1 || r.prevHash !== prev || createHash("sha256").update(body).digest("hex") !== r.hash)
      return false;
    prev = r.hash;
  }
  return rows.length > 0;
}

/** The host's payout settings as the cases save them, with the given ones changed. */
export const payouts = (over: Record<string, unknown> = {}) => ({
  providers: ["manual"],
  stripe: { dashboard: "express", losses: "stripe", agencyCharge: "direct" },
  commission: { bps: 1000, fixedCents: 0, providerFeesBy: "platform" },
  holdDays: 0,
  interval: "monthly",
  minimumCents: 100,
  release: "approval",
  refundCommission: "proportional",
  disputeCostsBy: "organisation",
  claimDays: 90,
  statements: "self_billing",
  sellerRequired: ["legal_name", "iban"],
  payoutAccount: { name: "Platform Ltd", iban: "EE38 2200 2210 2014 5685", bic: "HABAEE2X" },
  ...over,
});

/** A payout run as the console's page reads it. */
export interface Run {
  id: string;
  number: number;
  provider: string;
  status: string;
  preparedBy: string | null;
  releasedBy: string | null;
  releasedHere: boolean;
  releasedAutomatically: boolean;
  payouts: {
    id: string;
    tenantId: string;
    amountCents: number;
    status: string;
    withheld: string[];
    statementNumber: string | null;
    failedReason: string | null;
    paidAt: string | null;
  }[];
}
