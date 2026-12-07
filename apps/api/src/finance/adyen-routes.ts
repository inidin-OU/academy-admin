/** The platform's Adyen for Platforms account (the portal's ADR 0205, M11). */
import type { FastifyInstance } from "fastify";
import { AuthError } from "../auth.js";
import { sealSecret } from "../org-audit.js";
import { adyenCheckKeys, adyenKeyHint, adyenUrls, PaymentError } from "../payment-providers.js";
import { SaveAdyen } from "./schemas.js";
import type { FinanceContext } from "./context.js";

type Tools = ReturnType<typeof adyenTools>;

/** What the Adyen routes share. */
function adyenTools(c: FinanceContext) {
  const { sql, portal, academyInvoicing } = c;
  const adyenStatus = async () => {
    const [row] = await sql<
      {
        live: boolean;
        livePrefix: string | null;
        merchantAccount: string;
        balancePlatform: string;
        liableBalanceAccount: string;
        keyHint: string;
        standard: boolean;
        platform: boolean;
        updatedAt: Date;
      }[]
    >`
      select live, live_prefix, merchant_account, balance_platform, liable_balance_account, key_hint, hmac_key is not null as standard, platform_hmac_key is not null as platform, updated_at
      from platform_adyen`;
    return {
      configured: !!row,
      live: row ? row.live : null,
      account: row
        ? {
            merchantAccount: row.merchantAccount,
            balancePlatform: row.balancePlatform,
            liableBalanceAccount: row.liableBalanceAccount,
            livePrefix: row.livePrefix,
            keyHint: row.keyHint,
            updatedAt: row.updatedAt.toISOString(),
          }
        : null,
      hmac: { standard: !!row?.standard, platform: !!row?.platform },
      webhookUrl: portal("/v1/payments/adyen/webhook"),
      platformWebhookUrl: portal("/v1/payments/adyen/platform-webhook"),
      academyInvoicing: await academyInvoicing(),
      dashboardUrl: row ? (row.live ? "https://ca-live.adyen.com" : "https://ca-test.adyen.com") : null,
    };
  };
  return { adyenStatus };
}

function getAdyenRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { read } = c;
  const { adyenStatus } = t;
  app.get("/api/finance/adyen", read, adyenStatus);
}

function putAdyenRoute(app: FastifyInstance, c: FinanceContext, t: Tools) {
  const { sql, auth, write, urls, master, logged } = c;
  const { adyenStatus } = t;
  /** Connects the platform's Adyen account: each of the three keys checked with Adyen, all of them sealed. */
  app.put("/api/finance/adyen", write, async (req) => {
    const body = SaveAdyen.parse(req.body);
    const key = master();
    const livePrefix = body.live ? (body.livePrefix ?? null) : null;
    const secrets = [body.checkoutKey, body.platformKey, body.lemKey, body.hmacKey ?? "", body.platformHmacKey ?? ""];
    let refused: "checkout" | "platform" | "lem" | null;
    try {
      refused = await adyenCheckKeys(
        {
          urls: adyenUrls({ live: body.live, livePrefix, override: urls.adyenUrl }),
          merchantAccount: body.merchantAccount,
          balancePlatform: body.balancePlatform,
          checkoutKey: body.checkoutKey,
          platformKey: body.platformKey,
          lemKey: body.lemKey,
        },
        secrets,
      );
    } catch (err) {
      logged(err, "adyen account check failed");
      if (err instanceof PaymentError && err.status >= 400 && err.status < 500)
        throw new AuthError(400, "adyen_account_invalid", err.message);
      throw new AuthError(502, "payment_provider", "Adyen could not be reached to check the keys; try again");
    }
    if (refused)
      throw new AuthError(
        400,
        "adyen_key_invalid",
        `Adyen did not accept the ${refused === "checkout" ? "Checkout" : refused === "platform" ? "balance platform" : "Legal Entity Management"} key`,
      );
    const s = (v: string | null | undefined) => (v ? sealSecret(key, v) : null);
    await sql`
      insert into platform_adyen (id, live, live_prefix, merchant_account, balance_platform, liable_balance_account, checkout_key, platform_key, lem_key,
        hmac_key, platform_hmac_key, key_hint, updated_by)
      values (true, ${body.live}, ${livePrefix}, ${body.merchantAccount}, ${body.balancePlatform}, ${body.liableBalanceAccount}, ${s(body.checkoutKey)},
        ${s(body.platformKey)}, ${s(body.lemKey)}, ${s(body.hmacKey)}, ${s(body.platformHmacKey)}, ${adyenKeyHint(body.checkoutKey)}, null)
      on conflict (id) do update set live = excluded.live, live_prefix = excluded.live_prefix, merchant_account = excluded.merchant_account,
        balance_platform = excluded.balance_platform, liable_balance_account = excluded.liable_balance_account, checkout_key = excluded.checkout_key,
        platform_key = excluded.platform_key, lem_key = excluded.lem_key, hmac_key = excluded.hmac_key, platform_hmac_key = excluded.platform_hmac_key,
        key_hint = excluded.key_hint, updated_by = null, updated_at = now()`;
    await auth.audit(
      req.staff!.id,
      "platform_adyen_connected",
      { merchantAccount: body.merchantAccount, balancePlatform: body.balancePlatform, live: body.live },
      req.ip,
    );
    return adyenStatus();
  });
}

function deleteAdyenRoute(app: FastifyInstance, c: FinanceContext) {
  const { sql, auth, write } = c;
  app.delete("/api/finance/adyen", write, async (req) => {
    const rows = await sql`delete from platform_adyen`;
    if (!rows.count) throw new AuthError(404, "not_found", "no platform Adyen account");
    await auth.audit(req.staff!.id, "platform_adyen_removed", {}, req.ip);
    return { ok: true };
  });
}

/** The platform's Adyen for Platforms account (the portal's ADR 0205, M11). In the order the routes always had. */
export function adyenRoutes(app: FastifyInstance, c: FinanceContext) {
  const t = adyenTools(c);
  getAdyenRoute(app, c, t);
  putAdyenRoute(app, c, t);
  deleteAdyenRoute(app, c);
}
