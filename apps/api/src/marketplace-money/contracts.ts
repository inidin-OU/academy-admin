/**
 * The portal's contracts of the marketplace (its platform-finance.ts) as far as the console needs them:
 * the sale models, providers, seller fields and tax kinds, and the forms the marketplace routes read.
 */
import { z } from "zod";

// ── The portal's contracts (platform-finance.ts), as far as these routes need them ──

/** How the marketplace sells: as the organisation's agent or reselling in its own name. */
export const SALE_MODELS = ["agency", "resale"] as const;
/** One of the sale models. */
export type SaleModel = (typeof SALE_MODELS)[number];
/** The providers the marketplace can pay organisations through, manual transfers included. */
export const MARKETPLACE_PROVIDERS = ["stripe", "mollie", "mangopay", "adyen", "viva", "manual"] as const;
/** One of the marketplace's payout providers. */
export type MarketplaceProvider = (typeof MARKETPLACE_PROVIDERS)[number];
/** The providers through which buyers can pay with Klarna. */
export const KLARNA_PROVIDERS = ["stripe", "mollie", "mangopay", "adyen", "viva"] as const;
/** The seller data the platform can require before it pays an organisation out. */
export const SELLER_FIELDS = [
  "legal_name",
  "address",
  "country",
  "tax_number",
  "vat_number",
  "registration_number",
  "iban",
] as const;
/** One field of a seller's data. */
export type SellerField = (typeof SELLER_FIELDS)[number];
/** The seller fields required unless the platform chooses others. */
export const DEFAULT_SELLER_REQUIRED: SellerField[] = ["legal_name", "address", "country", "tax_number", "iban"];
/** What a tax rate applies to: every kind (*), a kind of sale or the commission. */
export const TAX_KINDS = ["*", "course", "live", "mentoring", "commission"] as const;
/** One kind a tax rate applies to. */
export type TaxKind = (typeof TAX_KINDS)[number];
/** Why a payout is withheld: a missing seller field, no self-billing agreement, or no ready account. */
export type PayoutWithheld =
  | SellerField
  | "self_billing"
  | "stripe_account"
  | "mollie_account"
  | "mangopay_account"
  | "adyen_account"
  | "viva_account";

/** An IBAN by its check digits (ISO 13616, mod 97). */
export function validIban(value: string): boolean {
  const iban = value.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}

const SaleModelSchema = z.enum(SALE_MODELS);
const ProviderSchema = z.enum(MARKETPLACE_PROVIDERS);
const unique = <T>(v: T[]) => [...new Set(v)];

/** The form of the payout settings, as the portal stores and reads them. */
export const MarketplacePayouts = z.object({
  providers: z.array(ProviderSchema).max(MARKETPLACE_PROVIDERS.length).transform(unique),
  stripe: z.object({
    dashboard: z.enum(["express", "full", "none"]),
    losses: z.enum(["stripe", "platform"]),
    agencyCharge: z.enum(["direct", "destination"]),
  }),
  commission: z.object({
    bps: z.number().int().min(0).max(10000),
    fixedCents: z.number().int().min(0).max(1_000_000),
    providerFeesBy: z.enum(["platform", "organisation"]),
  }),
  holdDays: z.number().int().min(0).max(365),
  interval: z.enum(["weekly", "monthly"]),
  minimumCents: z.number().int().min(0).max(10_000_000),
  release: z.enum(["approval", "automatic"]),
  refundCommission: z.enum(["proportional", "keep"]),
  refundLimit: z
    .object({
      buyer: z.number().int().min(0).max(1000),
      organisation: z.number().int().min(0).max(100_000),
      days: z.number().int().min(1).max(3650),
    })
    .default({ buyer: 3, organisation: 20, days: 365 }),
  disputeCostsBy: z.enum(["organisation", "platform"]),
  claimDays: z.number().int().min(1).max(3650),
  statements: z.enum(["self_billing", "organisation_invoices"]),
  sellerRequired: z
    .array(z.enum(SELLER_FIELDS))
    .transform(unique)
    .default(() => [...DEFAULT_SELLER_REQUIRED]),
  payoutAccount: z
    .object({
      name: z.string().trim().min(1).max(70),
      iban: z
        .string()
        .trim()
        .refine((v) => validIban(v), "not a valid IBAN")
        .transform((v) => v.replace(/\s+/g, "").toUpperCase()),
      bic: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z0-9]{8}([A-Z0-9]{3})?$/, "a BIC has 8 or 11 characters")
        .nullable()
        .optional(),
    })
    .nullable()
    .default(null),
  invoicing: z.enum(["stripe", "academy"]).default("stripe"),
  klarna: z.array(z.enum(KLARNA_PROVIDERS)).max(KLARNA_PROVIDERS.length).transform(unique).default([]),
  issuer: z
    .object({
      name: z.string().trim().min(1).max(200),
      address: z.string().trim().max(500).default(""),
      vatNumber: z.string().trim().max(30).nullable().optional(),
      registrationNumber: z.string().trim().max(50).nullable().optional(),
    })
    .nullable()
    .default(null),
});
export type MarketplacePayouts = z.output<typeof MarketplacePayouts>;

/** The form that turns the marketplace on or off and says which ways of selling it allows. */
export const SaveMarketplace = z
  .object({
    enabled: z.boolean(),
    allowOwn: z.boolean(),
    allowMarketplace: z.boolean(),
    acknowledged: z.boolean().optional(),
    saleModel: SaleModelSchema.optional(),
  })
  .refine((v) => !v.enabled || v.allowOwn || v.allowMarketplace, {
    message: "allow at least one way",
    path: ["allowMarketplace"],
  });
/** The form of an organisation's exception from the platform's defaults; null keeps the default. */
export const SaveMarketplaceException = z.object({
  allowOwn: z.boolean().nullable(),
  allowMarketplace: z.boolean().nullable(),
  saleModel: SaleModelSchema.nullable().optional(),
  providers: z.array(ProviderSchema).max(MARKETPLACE_PROVIDERS.length).transform(unique).nullable().optional(),
  commissionBps: z.number().int().min(0).max(10000).nullable().optional(),
  commissionFixedCents: z.number().int().min(0).max(1_000_000).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});
/** The form of one tax rate: a country (or *), a kind and the rate in basis points. */
export const TaxRate = z.object({
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^(\*|[A-Z]{2})$/, "a two-letter country code or *"),
  kind: z.enum(TAX_KINDS),
  rateBps: z.number().int().min(0).max(10000),
  note: z.string().trim().max(300).nullable().optional(),
});
export type TaxRate = z.output<typeof TaxRate>;
/** The form that replaces the platform's table of tax rates. */
export const SaveTaxRates = z.object({ rates: z.array(TaxRate).max(500) });
/** The form of a claim settled outside Academy: the amount and a note. */
export const SettleClaimRequest = z.object({
  amountCents: z.number().int().min(1).max(100_000_000),
  note: z.string().trim().min(3).max(300),
});
/** The form that marks a released payout paid or failed, with a reason. */
export const MarkPayoutRequest = z.object({ paid: z.boolean(), reason: z.string().trim().max(300).optional() });
/** The providers a payout run can be prepared for, manual transfers first. */
export const RUN_PROVIDERS = [
  "manual",
  "stripe",
  "mollie",
  "mangopay",
  "adyen",
  "viva",
] as const satisfies readonly MarketplaceProvider[];
/** One provider a payout run is prepared for. */
export type RunProvider = (typeof RUN_PROVIDERS)[number];
/** The form that prepares a run, for the manual transfers unless a provider is named. */
export const PreparePayoutRunRequest = z.object({ provider: z.enum(RUN_PROVIDERS).default("manual") });
