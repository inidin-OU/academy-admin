/** Stripe: the platform's account, its webhook, past payments, payouts to sellers and the console's own calls. */
import { fail, type Obj, send } from "./common.js";

/** The id of a Stripe object or of an expanded one (the portal's providerId). */
export function providerId(value: unknown): string | null {
  return typeof value === "string"
    ? value
    : value && typeof value === "object" && "id" in value && typeof (value as Obj).id === "string"
      ? (value as Obj).id
      : null;
}

// ── Stripe ──────────────────────────────────────────────────────────────

/** The start and end of a Stripe key, to show which one is stored without showing it. */
export const stripeKeyHint = (secretKey: string) => `${secretKey.slice(0, 8)}…${secretKey.slice(-4)}`;
/** Whether a Stripe key is a live one (secret or restricted). */
export const isLiveKey = (secretKey: string) => /^(sk|rk)_live_/.test(secretKey);

/** The events the platform's webhook must send (the portal's PLATFORM_WEBHOOK_EVENTS). */
export const PLATFORM_WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "charge.refunded",
  "invoice.paid",
  "invoice.voided",
  "invoice.marked_uncollectible",
  "invoice.payment_failed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "charge.dispute.created",
  "charge.dispute.closed",
] as const;
/** What the Connect webhook must send (the portal's CONNECT_WEBHOOK_EVENTS). */
export const CONNECT_WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "charge.refunded",
  "charge.dispute.created",
  "charge.dispute.closed",
] as const;

/** The platform's Stripe account: its host and secret key. */
export interface StripeAccess {
  apiUrl: string;
  secretKey: string;
}

/** The Stripe account behind a secret key: checks the key and names the account (the portal's fetchAccount). */
export async function stripeAccount(
  apiUrl: string,
  secretKey: string,
): Promise<{ id: string | null; name: string | null }> {
  const r = await send(
    "Stripe",
    `${apiUrl}/v1/account`,
    { headers: { authorization: `Bearer ${secretKey}` }, timeoutMs: 15_000 },
    [secretKey],
  );
  const json = r.json as {
    id?: string;
    business_profile?: { name?: string | null };
    settings?: { dashboard?: { display_name?: string | null } };
    error?: { message?: string };
  };
  if (r.status === 401) throw fail("Stripe", 401, json.error?.message ?? "invalid API key", [secretKey]);
  // Restricted keys may not read the account: the key still works for Checkout.
  if (r.status === 403) return { id: null, name: null };
  if (!r.ok) throw fail("Stripe", r.status, json.error?.message ?? `Stripe answered ${r.status}`, [secretKey]);
  return { id: json.id ?? null, name: json.settings?.dashboard?.display_name ?? json.business_profile?.name ?? null };
}

async function stripeJson(
  s: StripeAccess,
  method: "GET" | "POST",
  path: string,
  form?: URLSearchParams,
  timeoutMs = 15_000,
): Promise<Obj> {
  const r = await send(
    "Stripe",
    `${s.apiUrl}/v1/${path}`,
    {
      method,
      headers: {
        authorization: `Bearer ${s.secretKey}`,
        "Stripe-Version": "2024-06-20",
        ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      },
      ...(form ? { body: form.toString() } : {}),
      timeoutMs,
    },
    [s.secretKey],
  );
  if (!r.ok) throw fail("Stripe", r.status, r.json.error?.message ?? `Stripe answered ${r.status}`, [s.secretKey]);
  return r.json;
}

interface Endpoint {
  id: string;
  url: string;
  status: string;
  enabled_events: string[];
}
async function ourEndpoint(s: StripeAccess, ourUrl: string): Promise<Endpoint | null> {
  const list = await stripeJson(s, "GET", "webhook_endpoints?limit=100");
  return ((list.data ?? []) as Endpoint[]).find((e) => e.url.replace(/\/$/, "") === ourUrl) ?? null;
}
const missingOf = (e: Endpoint) =>
  e.enabled_events.includes("*") ? [] : PLATFORM_WEBHOOK_EVENTS.filter((x) => !e.enabled_events.includes(x));

/** Whether the platform's webhook is there and which events it lacks; `error` when Stripe couldn't be asked. */
export type WebhookStatus = { found: boolean; missing: string[]; error: boolean };
/** As the portal's: one value for a minute, forgotten when the platform's account changes. */
let cached: { at: number; key: string; value: WebhookStatus } | null = null;
/** Forgets the cached webhook status, so that the next look asks Stripe again. */
export const forgetWebhookStatus = () => {
  cached = null;
};

/** Is the webhook that points at the portal there, and what does it lack? (cached for a minute, as the portal's) */
export async function webhookStatus(s: StripeAccess, ourUrl: string): Promise<WebhookStatus> {
  const key = `${stripeKeyHint(s.secretKey)}|${ourUrl}`;
  if (cached && cached.key === key && Date.now() - cached.at < 60_000) return cached.value;
  let value: WebhookStatus;
  try {
    const e = await ourEndpoint(s, ourUrl);
    value = { found: !!e, missing: e ? missingOf(e) : [...PLATFORM_WEBHOOK_EVENTS], error: false };
  } catch {
    // A restricted key may not read webhook endpoints.
    value = { found: false, missing: [], error: true };
  }
  cached = { at: Date.now(), key, value };
  return value;
}

/** Adds the missing events to the endpoint that points at the portal (the portal's ensurePlatformWebhook). */
export async function ensurePlatformWebhook(s: StripeAccess, ourUrl: string): Promise<string> {
  const e = await ourEndpoint(s, ourUrl);
  if (!e) return `no webhook endpoint for ${ourUrl}`;
  const missing = missingOf(e);
  if (!missing.length) return "webhook complete";
  const form = new URLSearchParams();
  [...new Set([...e.enabled_events, ...missing])].forEach((x, i) => form.append(`enabled_events[${i}]`, x));
  await stripeJson(s, "POST", `webhook_endpoints/${encodeURIComponent(e.id)}`, form);
  cached = null;
  return `webhook events added: ${missing.join(", ")}`;
}

/** Pages through a Stripe list, at most `pages` pages of 100 (the portal's listAll). */
export async function* stripeList(s: StripeAccess, path: string, pages = 50): AsyncGenerator<Obj> {
  let after: string | null = null;
  for (let page = 0; page < pages; page++) {
    const sep = path.includes("?") ? "&" : "?";
    const list = await stripeJson(
      s,
      "GET",
      `${path}${sep}limit=100${after ? `&starting_after=${encodeURIComponent(after)}` : ""}`,
      undefined,
      20_000,
    );
    const data = (list.data ?? []) as Obj[];
    for (const item of data) yield item;
    if (!list.has_more || !data.length) return;
    after = String(data[data.length - 1]!.id);
  }
}

/**
 * Pays a marketplace payout into the organisation's connected account (the portal's
 * stripe-connect.ts transferPayout): the same form and the same idempotency key, `payout-<id>`, so
 * Stripe makes one transfer per payout however often it is asked, by the portal or the console.
 */
export async function stripeTransfer(
  s: StripeAccess,
  p: { payoutId: string; accountId: string; amountCents: number; currency: string; statementNumber: string },
): Promise<string> {
  const form = new URLSearchParams({
    amount: String(p.amountCents),
    currency: p.currency.toLowerCase(),
    destination: p.accountId,
    transfer_group: p.statementNumber,
    description: p.statementNumber,
    "metadata[academy_payout]": p.payoutId,
  });
  const r = await send(
    "Stripe",
    `${s.apiUrl}/v1/transfers`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${s.secretKey}`,
        "content-type": "application/x-www-form-urlencoded",
        "Stripe-Version": "2024-06-20",
        "idempotency-key": `payout-${p.payoutId}`,
      },
      body: form.toString(),
      timeoutMs: 20_000,
    },
    [s.secretKey],
  );
  if (!r.ok) throw fail("Stripe", r.status, r.json.error?.message ?? `Stripe answered ${r.status}`, [s.secretKey]);
  return String(r.json.id);
}

/**
 * A Stripe call the console makes on its own (an add-on invoice), with an idempotency key for a
 * POST so that a repeat within Stripe's 24 hours makes nothing twice. Fields are flat form keys
 * ("metadata[x]": "y"); undefined ones are left out.
 */
export async function stripeCall(
  s: StripeAccess,
  method: "GET" | "POST",
  path: string,
  fields?: Record<string, string | number | boolean | undefined>,
  idempotencyKey?: string,
): Promise<Obj> {
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(fields ?? {})) if (v !== undefined) form.append(k, String(v));
  const r = await send(
    "Stripe",
    `${s.apiUrl}/v1/${path}`,
    {
      method,
      headers: {
        authorization: `Bearer ${s.secretKey}`,
        "Stripe-Version": "2024-06-20",
        ...(method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}),
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      },
      ...(method === "POST" ? { body: form.toString() } : {}),
      timeoutMs: 20_000,
    },
    [s.secretKey],
  );
  if (!r.ok) throw fail("Stripe", r.status, r.json.error?.message ?? `Stripe answered ${r.status}`, [s.secretKey]);
  return r.json;
}

/**
 * Whether Stripe Tax is ready in this account (its tax settings): with automatic tax on, Stripe
 * refuses every Checkout and invoice while it isn't (e.g. without a head office). Null when Stripe
 * couldn't be asked.
 */
export async function stripeTaxStatus(s: StripeAccess): Promise<{ active: boolean; missing: string[] } | null> {
  try {
    const t = await stripeCall(s, "GET", "tax/settings");
    const missing = (t.status_details?.pending?.missing_fields ?? []) as unknown[];
    return { active: t.status === "active", missing: missing.filter((m): m is string => typeof m === "string") };
  } catch {
    return null;
  }
}
