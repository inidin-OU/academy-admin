/** Viva: its hosts, checking the marketplace's and the ISV's credentials, and the ISV's webhooks. */
import { basic, fail, type Obj, PaymentError, send } from "./common.js";

// ── Viva ────────────────────────────────────────────────────────────────

/** The end of a Viva key, to show which one is stored without showing it. */
export const vivaKeyHint = (key: string) => `…${key.slice(-4)}`;
/** Viva's hosts: its accounts (tokens), its API and its older host. */
export interface VivaUrls {
  accounts: string;
  api: string;
  legacy: string;
}
/** Viva's demo or live hosts, or one host for a test double (the portal's vivaUrls). */
export function vivaUrls(p: { live: boolean; override: string }): VivaUrls {
  if (p.override) return { accounts: p.override, api: p.override, legacy: p.override };
  return p.live
    ? {
        accounts: "https://accounts.vivapayments.com",
        api: "https://api.vivapayments.com",
        legacy: "https://www.vivapayments.com",
      }
    : {
        accounts: "https://demo-accounts.vivapayments.com",
        api: "https://demo-api.vivapayments.com",
        legacy: "https://demo.vivapayments.com",
      };
}
/** The platform's Viva marketplace account: merchant id, API key, client and source code. */
export interface VivaMarketplace {
  merchantId: string;
  apiKey: string;
  clientId: string;
  clientSecret: string;
  sourceCode: string;
}
/** The platform's Viva ISV account: its client and its reseller's id and key. */
export interface VivaIsv {
  clientId: string;
  clientSecret: string;
  resellerId: string;
  resellerKey: string;
}
/** The platform's Viva accounts, each null while it isn't set up. */
export interface VivaAccess {
  urls: VivaUrls;
  marketplace: VivaMarketplace | null;
  isv: VivaIsv | null;
}
const vivaSecrets = (c: VivaAccess) =>
  [c.marketplace?.apiKey, c.marketplace?.clientSecret, c.isv?.clientSecret, c.isv?.resellerKey].filter(
    (s): s is string => !!s,
  );

async function vivaToken(c: VivaAccess, id: string, secret: string): Promise<string> {
  const r = await send(
    "Viva",
    `${c.urls.accounts}/connect/token`,
    {
      method: "POST",
      headers: { authorization: basic(id, secret), "content-type": "application/x-www-form-urlencoded" },
      body: "grant_type=client_credentials",
    },
    vivaSecrets(c),
  );
  if (!r.ok || typeof r.json.access_token !== "string")
    throw fail(
      "Viva",
      r.status === 200 ? 502 : r.status,
      String(r.json.error_description ?? r.json.error ?? `Viva answered ${r.status}`).slice(0, 300),
      vivaSecrets(c),
    );
  return r.json.access_token as string;
}

async function vivaSend(
  c: VivaAccess,
  url: string,
  authorization: string,
  method: "GET" | "POST",
  body?: unknown,
): Promise<Obj> {
  const r = await send(
    "Viva",
    url,
    {
      method,
      headers: { authorization, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    vivaSecrets(c),
  );
  if (!r.ok) {
    const j = r.json as unknown;
    const message = Array.isArray(j)
      ? j.join("; ")
      : String(r.json.Message ?? r.json.message ?? r.json.title ?? `Viva answered ${r.status}`);
    throw fail("Viva", r.status, message, vivaSecrets(c));
  }
  return r.json;
}

/** Checks the credentials (the portal's checkCredentials): returns what Viva refused, or null. */
export async function vivaCheckCredentials(
  c: VivaAccess,
): Promise<"marketplace_client" | "marketplace_key" | "isv_client" | null> {
  const refused = (err: unknown) =>
    err instanceof PaymentError && (err.status === 400 || err.status === 401 || err.status === 403);
  if (c.marketplace) {
    const m = c.marketplace;
    try {
      await vivaToken(c, m.clientId, m.clientSecret);
    } catch (err) {
      if (refused(err)) return "marketplace_client";
      throw err;
    }
    try {
      // The webhook key of the marketplace account: its merchant id and API key on the older host.
      const json = await vivaSend(
        c,
        `${c.urls.legacy}/api/messages/config/token`,
        basic(m.merchantId, m.apiKey),
        "GET",
      );
      if (typeof (json.Key ?? json.key) !== "string")
        throw new PaymentError("Viva", 502, "Viva returned no webhook key");
    } catch (err) {
      if (refused(err)) return "marketplace_key";
      throw err;
    }
  }
  if (c.isv) {
    try {
      await vivaToken(c, c.isv.clientId, c.isv.clientSecret);
    } catch (err) {
      if (refused(err)) return "isv_client";
      throw err;
    }
  }
  return null;
}

/** The ISV events the portal listens to, registered at Viva for its ISV webhook address (the portal's registerIsvWebhooks). */
export const VIVA_ISV_EVENTS = [1796, 1797, 8193, 8194] as const;
/** Registers those events for the ISV account's webhook address, one by one. */
export async function vivaRegisterIsvWebhooks(c: VivaAccess, url: string): Promise<void> {
  if (!c.isv) throw new PaymentError("Viva", 409, "the platform's Viva ISV account isn't set up");
  const token = await vivaToken(c, c.isv.clientId, c.isv.clientSecret);
  for (const eventTypeId of VIVA_ISV_EVENTS)
    await vivaSend(c, `${c.urls.api}/isv/v1/webhooks`, `Bearer ${token}`, "POST", { url, eventTypeId });
}
