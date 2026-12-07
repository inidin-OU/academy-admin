/** What the finance routes accept: the ledger's filter and each provider's account form. */
import { z } from "zod";

export const KINDS = [
  "premium",
  "organisation_plan",
  "organisation_addon",
  "course_order",
  "course_feature",
  "organisation_sale",
  "other",
] as const;
export const STATUSES = ["paid", "failed", "refunded", "void"] as const;
export const PaymentFilter = z.object({
  kind: z.enum(KINDS).optional(),
  status: z.enum(STATUSES).optional(),
  accountId: z.uuid().optional(),
  tenantId: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  q: z.string().trim().max(200).optional(),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});

export const whsec = z
  .string()
  .trim()
  .regex(/^whsec_[A-Za-z0-9+/=]{10,}$/, "a webhook signing secret starts with whsec_");
export const SaveStripe = z.object({
  secretKey: z
    .string()
    .trim()
    .regex(/^(sk|rk)_(test|live)_[A-Za-z0-9]{10,}$/, "a Stripe secret key starts with sk_live_, sk_test_ or rk_")
    .optional(),
  webhookSecret: whsec.optional(),
  automaticTax: z.boolean().default(false),
  invoices: z.boolean().default(false),
});
export const SaveConnectWebhook = z.object({ connectWebhookSecret: whsec.nullable() });
export const SaveMollie = z.object({
  apiKey: z
    .string()
    .trim()
    .regex(/^(live|test)_[A-Za-z0-9]{20,}$/, "a Mollie API key starts with live_ or test_")
    .optional(),
  app: z
    .object({
      clientId: z
        .string()
        .trim()
        .regex(/^app_[A-Za-z0-9]{10,}$/, "a Mollie client id starts with app_"),
      clientSecret: z.string().trim().min(20).max(200),
    })
    .nullable()
    .optional(),
});
export const SaveMangopay = z.object({
  clientId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{2,100}$/, "the client id from Mangopay's dashboard"),
  apiKey: z.string().trim().min(10).max(200),
  sandbox: z.boolean(),
  hookEmail: z.email().max(200).nullable().optional(),
});
export const adyenKey = z.string().trim().min(20).max(500);
export const hexKey = z
  .string()
  .trim()
  .regex(/^[0-9A-Fa-f]{32,128}$/, "an HMAC key in hexadecimal, as Adyen shows it");
export const SaveAdyen = z
  .object({
    live: z.boolean(),
    livePrefix: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9-]{3,100}$/)
      .nullable()
      .optional(),
    merchantAccount: z.string().trim().min(2).max(100),
    balancePlatform: z.string().trim().min(2).max(100),
    liableBalanceAccount: z
      .string()
      .trim()
      .regex(/^BA[A-Z0-9]{10,40}$/, "a balance account id (BA…)"),
    checkoutKey: adyenKey,
    platformKey: adyenKey,
    lemKey: adyenKey,
    hmacKey: hexKey.nullable().optional(),
    platformHmacKey: hexKey.nullable().optional(),
  })
  .refine((v) => !v.live || !!v.livePrefix, {
    message: "the live Checkout prefix is needed in live mode",
    path: ["livePrefix"],
  });
export const vivaSecret = z.string().trim().min(8).max(500);
export const vivaId = z.string().trim().min(3).max(200);
export const SaveViva = z
  .object({
    live: z.boolean(),
    partnerName: z.string().trim().min(2).max(100),
    logoUrl: z
      .url()
      .max(500)
      .refine((u) => u.startsWith("https://"), "an https address"),
    marketplace: z
      .object({
        merchantId: z.uuid(),
        apiKey: vivaSecret,
        clientId: vivaId,
        clientSecret: vivaSecret,
        sourceCode: z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9_-]{1,50}$/, "the payment source's code, as Self Care shows it"),
      })
      .nullable()
      .default(null),
    isv: z
      .object({ clientId: vivaId, clientSecret: vivaSecret, resellerId: vivaId, resellerKey: vivaSecret })
      .nullable()
      .default(null),
  })
  .refine((v) => !!v.marketplace || !!v.isv, {
    message: "the marketplace account, the ISV account, or both",
    path: ["marketplace"],
  });
