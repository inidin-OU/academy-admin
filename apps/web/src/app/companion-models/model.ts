/** What the learning app models page reads from the API, its dialog's form values, and how it shows sizes and days. */
import type { ReactNode } from "react";
import type { MessageKey } from "@/lib/i18n";
import { format } from "@/lib/dates";

/** One local model the learning app may run, with its file's state on the portal. */
export interface Model {
  id: string;
  displayName: string;
  family: string;
  format: string;
  provider: string;
  licenseSpdx: string;
  licenseUrl: string;
  modelCardUrl: string | null;
  minRamMb: number;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  sourceUrl: string;
  listed: boolean;
  state: "pending" | "fetching" | "ready" | "failed";
  fetchedBytes: number;
  fetchStartedAt: string | null;
  fetchedAt: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  version: string | null;
  parameterCount: number | null;
  quantization: string | null;
  contextTokens: number | null;
  languages: string[];
  capabilities: string[];
  summaryDe: string | null;
  summaryEn: string | null;
  releasedOn: string | null;
}
/** What the listed file can do (the portal's ADR 0392). */
export const CAPABILITIES = ["chat", "instructions", "tools", "json", "vision", "reasoning"] as const;
/** A key that signs the catalog, with its public parts. */
export interface Key {
  kid: string;
  kty: string | null;
  crv: string | null;
  x: string | null;
  y: string | null;
  createdAt: string;
  retiredAt: string | null;
}
/** The page's data: the models, the signing keys and the catalog's version. */
export interface View {
  models: Model[];
  keys: Key[];
  version: number;
}

/** A moment as day and time. */
export const day = (iso: string) =>
  format(iso, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const GB = 1024 ** 3;
const MB = 1024 ** 2;
/** A file size in GiB, or in MiB below one GiB. */
export const size = (bytes: number) =>
  bytes >= GB ? `${(bytes / GB).toFixed(2)} GiB` : `${(bytes / MB).toFixed(1)} MiB`;

/** The dialog's values, as its fields hold them. */
export interface Form {
  id: string;
  displayName: string;
  family: string;
  format: string;
  provider: string;
  licenseSpdx: string;
  licenseUrl: string;
  modelCardUrl: string;
  minRamMb: string;
  fileName: string;
  sizeBytes: string;
  sha256: string;
  sourceUrl: string;
  version: string;
  parameterCount: string;
  quantization: string;
  contextTokens: string;
  languages: string;
  capabilities: string[];
  summaryDe: string;
  summaryEn: string;
  releasedOn: string;
}
/** Sets one of the dialog's values. */
export type SetField = <K extends keyof Form>(k: K, v: Form[K]) => void;
/** A required text field for one value, with its hint below (the dialog's own helper). */
export type TextField = (
  k: keyof Form,
  props?: Record<string, unknown>,
  wide?: boolean,
  hintKey?: MessageKey,
) => ReactNode;

/** An optional whole number from a field (spaces and separators allowed): empty is null. */
export const count = (v: string) => (v.trim() ? Number(v.replace(/[\s.,_']/g, "")) : null);
/** The fields that say which file is fetched; changing one fetches it again. */
export const FILE_FIELDS = ["fileName", "sizeBytes", "sha256", "sourceUrl"] as const;
/** The dialog's field with its label. */
export const label = "grid gap-1";
/** A field's hint below it. */
export const hint = "text-xs text-slate-500";
