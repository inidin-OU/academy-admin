import { api, ApiError } from "@/lib/api";
import type { Webhook } from "./webhook-warning";

/** What the console's API says of the platform's account at each payment provider (GET /api/finance/<provider>). */
export interface Stripe {
  configured: boolean;
  live: boolean | null;
  account: { id: string | null; name: string | null; keyHint: string; updatedAt: string } | null;
  webhookUrl: string | null;
  webhookEvents: string[];
  automaticTax: boolean;
  tax: { active: boolean; missing: string[] } | null;
  invoices: boolean;
  webhook: Webhook;
  lastEventAt: string | null;
  lastEventType: string | null;
  backfilledAt: string | null;
  dashboardUrl: string | null;
  connect: { webhookUrl: string | null; webhookEvents: string[]; configured: boolean };
}
export interface Mollie {
  configured: boolean;
  testmode: boolean | null;
  account: { organizationId: string | null; name: string | null; keyHint: string; updatedAt: string } | null;
  app: { clientId: string } | null;
  redirectUri: string | null;
  academyInvoicing: boolean;
  dashboardUrl: string | null;
}
export interface Mangopay {
  configured: boolean;
  sandbox: boolean | null;
  account: { clientId: string; keyHint: string; hookEmail: string | null; updatedAt: string } | null;
  hooks: { needed: number; missing: string[] };
  webhookUrl: string | null;
  academyInvoicing: boolean;
  dashboardUrl: string | null;
}
export interface Adyen {
  configured: boolean;
  live: boolean | null;
  account: {
    merchantAccount: string;
    balancePlatform: string;
    liableBalanceAccount: string;
    livePrefix: string | null;
    keyHint: string;
    updatedAt: string;
  } | null;
  hmac: { standard: boolean; platform: boolean };
  webhookUrl: string | null;
  platformWebhookUrl: string | null;
  academyInvoicing: boolean;
  dashboardUrl: string | null;
}
export interface Viva {
  configured: boolean;
  live: boolean | null;
  account: {
    partnerName: string;
    logoUrl: string;
    merchantId: string | null;
    clientId: string | null;
    sourceCode: string | null;
    isvClientId: string | null;
    resellerId: string | null;
    keyHint: string;
    updatedAt: string;
  } | null;
  marketplace: boolean;
  isv: boolean;
  isvWebhooks: boolean;
  webhookUrl: string | null;
  isvWebhookUrl: string | null;
  returnUrl: string | null;
  failureUrl: string | null;
  academyInvoicing: boolean;
  dashboardUrl: string | null;
}

export const secret = { type: "password", autoComplete: "off", spellCheck: false } as const;
export const get = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
export const opt = (f: FormData, k: string) => get(f, k) || undefined;

export const KEYS = ["stripe", "mollie", "mangopay", "adyen", "viva"] as const;
export type Key = (typeof KEYS)[number];
export const NAMES: Record<Key, string> = {
  stripe: "Stripe",
  mollie: "Mollie",
  mangopay: "Mangopay",
  adyen: "Adyen for Platforms",
  viva: "Viva.com",
};
export interface All {
  stripe: Stripe | null;
  mollie: Mollie | null;
  mangopay: Mangopay | null;
  adyen: Adyen | null;
  viva: Viva | null;
}
/** Every provider's state; one that fails to load is left out rather than taking the page down, a refusal is shown. */
export const loadAll = async (): Promise<All> => {
  const [stripe, mollie, mangopay, adyen, viva] = await Promise.all(
    [
      api<Stripe>("/finance/stripe"),
      api<Mollie>("/finance/mollie"),
      api<Mangopay>("/finance/mangopay"),
      api<Adyen>("/finance/adyen"),
      api<Viva>("/finance/viva"),
      // A refusal is the page's answer, not "not connected".
    ].map((r) =>
      (r as Promise<unknown>).catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 403) throw e;
        return null;
      }),
    ),
  );
  return { stripe, mollie, mangopay, adyen, viva } as All;
};
export type Act = <R>(fn: () => Promise<R>) => Promise<R | undefined>;

/** What a connected provider's part needs: the page's way to change it, and whether it is open. */
export interface Frame {
  write: boolean;
  busy: boolean;
  act: Act;
  /** Loads the page again after a dialog saved. */
  reload: () => Promise<unknown>;
  error: string | null;
  open: boolean;
  onToggle: (open: boolean) => void;
  notice: string | null;
  onNotice: (text: string | null) => void;
}

/** What a provider's keys dialog needs: open or not, adding (with the setup steps) or changing. */
export interface KeysProps {
  open: boolean;
  adding: boolean;
  onClose: () => void;
  /** Loads the page again after the keys were saved. */
  reload: () => Promise<unknown>;
  /** After the keys were saved and the page loaded again; a text to show in the provider's part. */
  onSaved: (notice?: string) => void;
}
