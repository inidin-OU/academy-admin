/*
 * The calls the portal makes to the payment providers while its platform team sets up the
 * platform's accounts (its payments/stripe.ts, mollie.ts, mangopay.ts, adyen.ts, viva.ts and
 * premium/webhook.ts), made the same way: checking keys, listing and pointing webhooks, reading
 * past payments. Only the providers' fixed addresses are called (tests point them elsewhere), never
 * following a redirect; a key never appears in an error, an answer or the log. Change a request
 * only together with the portal.
 *
 * Here: Mangopay and Adyen. The parts are in payment-providers/: the common request (common.ts) and one file
 * each for Stripe, Mollie and Viva.
 */
import { basic, fail, type Obj, PaymentError, send } from "./payment-providers/common.js";

export { PaymentError } from "./payment-providers/common.js";
export { isMollieTestKey, mollieKeyHint, mollieOrganization } from "./payment-providers/mollie.js";
export {
  CONNECT_WEBHOOK_EVENTS,
  ensurePlatformWebhook,
  forgetWebhookStatus,
  isLiveKey,
  PLATFORM_WEBHOOK_EVENTS,
  providerId,
  type StripeAccess,
  stripeAccount,
  stripeCall,
  stripeKeyHint,
  stripeList,
  stripeTaxStatus,
  stripeTransfer,
  type WebhookStatus,
  webhookStatus,
} from "./payment-providers/stripe.js";
export {
  VIVA_ISV_EVENTS,
  type VivaAccess,
  vivaCheckCredentials,
  type VivaIsv,
  vivaKeyHint,
  type VivaMarketplace,
  vivaRegisterIsvWebhooks,
  type VivaUrls,
  vivaUrls,
} from "./payment-providers/viva.js";

// ── Mangopay ────────────────────────────────────────────────────────────

/** Mangopay's sandbox host. */
export const MANGOPAY_SANDBOX_URL = "https://api.sandbox.mangopay.com";
/** Mangopay's live host. */
export const MANGOPAY_PRODUCTION_URL = "https://api.mangopay.com";
/** The end of a Mangopay key, to show which one is stored without showing it. */
export const mangopayKeyHint = (apiKey: string) => `…${apiKey.slice(-4)}`;
/** The host to call: a test double's address when one is set, else the sandbox or the live one. */
export const mangopayUrl = (override: string, sandbox: boolean) =>
  override || (sandbox ? MANGOPAY_SANDBOX_URL : MANGOPAY_PRODUCTION_URL);

/** The events the portal follows (its HOOK_EVENTS). */
export const MANGOPAY_HOOK_EVENTS = [
  "PAYIN_NORMAL_SUCCEEDED",
  "PAYIN_NORMAL_FAILED",
  "PAYIN_REFUND_SUCCEEDED",
  "DISPUTE_CREATED",
  "DISPUTE_CLOSED",
  "PAYOUT_NORMAL_SUCCEEDED",
  "PAYOUT_NORMAL_FAILED",
  "PAYOUT_REFUND_SUCCEEDED",
  "USER_ACCOUNT_ACTIVATED",
  "USER_KYC_REGULAR",
  "USER_KYC_LIGHT",
  "IDENTITY_VERIFICATION_VALIDATED",
  "IDENTITY_VERIFICATION_FAILED",
  "RECIPIENT_ACTIVE",
  "RECIPIENT_CANCELED",
] as const;

/** The platform's Mangopay account: its host, client id and API key. */
export interface MangopayAccess {
  apiUrl: string;
  clientId: string;
  apiKey: string;
}

/** A token for the platform's account; Mangopay gives one only for a valid pair (the portal's checkCredentials). */
export async function mangopayToken(m: MangopayAccess): Promise<string> {
  const r = await send(
    "Mangopay",
    `${m.apiUrl}/v2.01/oauth/token`,
    {
      method: "POST",
      headers: { authorization: basic(m.clientId, m.apiKey), "content-type": "application/x-www-form-urlencoded" },
      body: "grant_type=client_credentials",
    },
    [m.apiKey],
  );
  if (!r.ok || typeof r.json.access_token !== "string") {
    throw fail(
      "Mangopay",
      r.status === 400 ? 401 : r.status,
      String(r.json.Message ?? r.json.error_description ?? r.json.error ?? `Mangopay answered ${r.status}`),
      [m.apiKey],
    );
  }
  return r.json.access_token as string;
}

/** One request to Mangopay's API: the method, the path under the client, its JSON body, and whether it is the retry. */
interface MangopayRequest {
  method: "GET" | "POST" | "PUT";
  path: string;
  body?: unknown;
  retried?: boolean;
}

async function mangopayCall(
  m: MangopayAccess,
  token: { value: string },
  { method, path, body, retried = false }: MangopayRequest,
): Promise<any> {
  const r = await send(
    "Mangopay",
    `${m.apiUrl}/v2.01/${encodeURIComponent(m.clientId)}/${path}`,
    {
      method,
      headers: { authorization: `Bearer ${token.value}`, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    [m.apiKey, token.value],
  );
  // A token that ran out early: once more with a new one.
  if (r.status === 401 && !retried) {
    token.value = await mangopayToken(m);
    return mangopayCall(m, token, { method, path, body, retried: true });
  }
  if (!r.ok) {
    const fields = r.json.errors ?? r.json.Errors;
    const detail =
      fields && typeof fields === "object"
        ? `: ${Object.entries(fields)
            .map(([k, v]) => `${k} ${String(v)}`)
            .join("; ")}`
        : "";
    throw fail("Mangopay", r.status, `${String(r.json.Message ?? `Mangopay answered ${r.status}`)}${detail}`, [
      m.apiKey,
      token.value,
    ]);
  }

  return r.json;
}

/** Points Mangopay's webhooks at the portal, one per event type (the portal's ensureHooks). Returns event → hook id. */
export async function ensureMangopayHooks(
  m: MangopayAccess,
  url: string,
  email: string | null,
  knownToken?: string,
): Promise<Record<string, string>> {
  // Mangopay limits how often a token is asked for: the one the check got serves here too.
  const token = { value: knownToken ?? (await mangopayToken(m)) };
  const existing = (await mangopayCall(m, token, { method: "GET", path: "hooks?per_page=100" })) as Obj[];
  const out: Record<string, string> = {};
  for (const event of MANGOPAY_HOOK_EVENTS) {
    const hook = (Array.isArray(existing) ? existing : []).find((h) => h.EventType === event);
    if (!hook) {
      const h = await mangopayCall(m, token, {
        method: "POST",
        path: "hooks",
        body: {
          EventType: event,
          Url: url,
          Tag: "academy",
          ...(email ? { Email: email } : {}),
        },
      });
      out[event] = String(h.Id);
      continue;
    }
    if (hook.Url !== url || hook.Status !== "ENABLED" || hook.Validity === "INVALID") {
      // An invalid hook comes back by switching it off and on again.
      if (hook.Validity === "INVALID")
        await mangopayCall(m, token, {
          method: "PUT",
          path: `hooks/${encodeURIComponent(String(hook.Id))}`,
          body: { Status: "DISABLED" },
        });
      await mangopayCall(m, token, {
        method: "PUT",
        path: `hooks/${encodeURIComponent(String(hook.Id))}`,
        body: { Url: url, Status: "ENABLED" },
      });
    }
    out[event] = String(hook.Id);
  }
  return out;
}

// ── Adyen ───────────────────────────────────────────────────────────────

/** The end of an Adyen key, to show which one is stored without showing it. */
export const adyenKeyHint = (key: string) => `…${key.slice(-4)}`;
/** Adyen's three APIs: Checkout, the balance platform and legal entities. */
export interface AdyenUrls {
  checkout: string;
  bcl: string;
  lem: string;
}
/** Adyen's test or live hosts (live Checkout with the account's prefix), or a test double (the portal's adyenUrls). */
export function adyenUrls(p: { live: boolean; livePrefix: string | null; override: string }): AdyenUrls {
  if (p.override)
    return { checkout: `${p.override}/checkout/v71`, bcl: `${p.override}/bcl/v2`, lem: `${p.override}/lem/v3` };
  return p.live
    ? {
        checkout: `https://${p.livePrefix}-checkout-live.adyenpayments.com/checkout/v71`,
        bcl: "https://balanceplatform-api-live.adyen.com/bcl/v2",
        lem: "https://kyc-live.adyen.com/lem/v3",
      }
    : {
        checkout: "https://checkout-test.adyen.com/v71",
        bcl: "https://balanceplatform-api-test.adyen.com/bcl/v2",
        lem: "https://kyc-test.adyen.com/lem/v3",
      };
}
/** The platform's Adyen account: its hosts, merchant account, balance platform and the three keys. */
export interface AdyenAccess {
  urls: AdyenUrls;
  merchantAccount: string;
  balancePlatform: string;
  checkoutKey: string;
  platformKey: string;
  lemKey: string;
}

/** One of Adyen's APIs as called: its base address, its key, and the secrets kept out of errors. */
interface AdyenApi {
  base: string;
  key: string;
  secrets: readonly string[];
}

async function adyenCall(
  { base, key, secrets }: AdyenApi,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<Obj> {
  const r = await send(
    "Adyen",
    `${base}/${path}`,
    {
      method,
      headers: { "x-api-key": key, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    secrets,
  );
  if (!r.ok) {
    const detail = Array.isArray(r.json.invalidFields)
      ? `: ${r.json.invalidFields.map((f: Obj) => `${f.name} ${f.message}`).join("; ")}`
      : "";
    throw fail(
      "Adyen",
      r.status,
      `${String(r.json.detail ?? r.json.message ?? r.json.title ?? `Adyen answered ${r.status}`)}${detail}`,
      secrets,
    );
  }
  return r.json;
}

/** Checks the three keys (the portal's checkKeys): returns which one Adyen refused, or null. */
export async function adyenCheckKeys(
  c: AdyenAccess,
  secrets: readonly string[],
): Promise<"checkout" | "platform" | "lem" | null> {
  const refused = (err: unknown) => err instanceof PaymentError && (err.status === 401 || err.status === 403);
  try {
    await adyenCall({ base: c.urls.checkout, key: c.checkoutKey, secrets }, "POST", "paymentMethods", {
      merchantAccount: c.merchantAccount,
    });
  } catch (err) {
    if (refused(err)) return "checkout";
    throw err;
  }
  try {
    await adyenCall(
      { base: c.urls.bcl, key: c.platformKey, secrets },
      "GET",
      `balancePlatforms/${encodeURIComponent(c.balancePlatform)}`,
    );
  } catch (err) {
    if (refused(err)) return "platform";
    throw err;
  }
  try {
    await adyenCall({ base: c.urls.lem, key: c.lemKey, secrets }, "GET", "legalEntities/LE00000000000000000000000");
  } catch (err) {
    if (refused(err)) return "lem";
    if (!(err instanceof PaymentError && err.status === 404)) throw err;
  }
  return null;
}
