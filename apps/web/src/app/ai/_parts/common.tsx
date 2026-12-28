"use client";

/** What the AI page's parts share: names of vendors, roles and tasks, amounts, error texts and the done note. */
import { type AiVendor, type ModelRole, type Purpose, PURPOSES, type SetupView } from "@/lib/ai";
import { ApiError } from "@/lib/api";
import { errorText, type MessageKey, PROVIDER_CODES, t } from "@/lib/i18n";

/** Runs a change and takes the set-up it returns; null when it worked, else the error to show. */
export type Apply = (fn: () => Promise<{ ai: SetupView }>) => Promise<string | null>;

/** The select's entry for typing a model's or voice's name instead. */
export const OTHER = "\u0000other";

export const tk = (key: string, values?: Record<string, string | number>) => t(key as MessageKey, values);
export const vendorName = (v: AiVendor) => tk(`ai.vendors.${v}`);
export const roleName = (r: ModelRole) => tk(`ai.roles.${r}`);
export const purposeName = (p: Purpose) => tk(`ai.purposes.${p}`);
export const amountOf = (s: string): number | null =>
  s.trim() === "" ? null : Math.max(0, Number(s.replace(",", ".")));
export const shown = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));

/**
 * The error's text, and for the provider's own answers what it said: the API names the role whose
 * model failed ("standard: …") or the task it can't give a provider ("routes.<task>: …").
 */
export function aiError(err: unknown): string {
  if (!(err instanceof ApiError)) return errorText("error");
  const text = errorText(err.code);
  const detail = err.detail;
  if (
    !detail ||
    detail === "check the fields" ||
    !["validation_failed", "voice_needs_newer_model", ...PROVIDER_CODES].includes(err.code)
  )
    return text;
  const role = /^(reasoning|standard|fast|embeddings|transcription|speech|pronunciation|voice): /.exec(detail);
  const task = /^routes\.([a-z_.]+): /.exec(detail);
  const said = role
    ? `${roleName(role[1] as ModelRole)}: ${detail.slice(role[0].length)}`
    : task && (PURPOSES as readonly string[]).includes(task[1]!)
      ? `${purposeName(task[1] as Purpose)}: ${detail.slice(task[0].length)}`
      : detail;
  return `${text} (${said})`;
}

/**
 * A form's onInvalidCapture: opens every closed <details> around the invalid field, so the browser
 * can focus it and say what is wrong instead of refusing to submit without a word.
 */
export function openToInvalid(e: { target: EventTarget | null }) {
  let section = (e.target as Element | null)?.closest?.("details") ?? null;
  while (section) {
    section.open = true;
    section = section.parentElement?.closest("details") ?? null;
  }
}

export function Done({ text }: { text: string | null }) {
  return text ? (
    <p role="status" className="text-sm text-emerald-700">
      {text}
    </p>
  ) : null;
}
