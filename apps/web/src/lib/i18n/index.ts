import en, { type Messages } from "./en";

type Leaves<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];
export type MessageKey = Leaves<Messages>;

const catalogues: Record<string, Messages> = { en };

/** The console's language; only English is written so far. */
export const locale = "en";

/** A text with its {placeholders} filled. */
export function t(key: MessageKey, values: Record<string, string | number> = {}): string {
  let node: unknown = catalogues[locale];
  for (const part of key.split(".")) node = (node as Record<string, unknown> | undefined)?.[part];
  const text = typeof node === "string" ? node : key;
  return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in values ? String(values[name]) : m));
}

/** Codes whose API message is what a provider answered: shown with the text, so the reason is plain. */
export const PROVIDER_CODES = new Set(["integration_provider", "integration_key_invalid", "integration_no_credit"]);

/** The text for a failed call: the code's text, and for a provider's failure what the provider said. */
export function apiErrorText(err: { code?: string; detail?: string | null } | null | undefined): string {
  const code = err?.code ?? "error";
  const text = errorText(code);
  return PROVIDER_CODES.has(code) && err?.detail ? `${text} ${t("errors.providerSaid", { detail: err.detail })}` : text;
}

/** The text for an API error code, or the general one. */
export function errorText(code: string): string {
  const key = `errors.${code}` as MessageKey;
  const text = t(key);
  return text === key ? t("errors.error") : text;
}
