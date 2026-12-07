/** The content credentials settings as the API returns them, the log, and the small helpers the parts share. */
import { api, ApiError } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";
import { date, format } from "@/lib/dates";

export type Mode = "test" | "production" | "off";
export interface Settings {
  mode: Mode;
  keySource: "server" | "okms";
  okms: {
    endpoint: string;
    okmsId: string;
    keyId: string;
    clientCert: string;
    access: { subject: string; notAfter: string } | null;
    hasClientKey: boolean;
  } | null;
  chain: {
    pem: string;
    isTest: boolean;
    subject: string | null;
    issuer: string | null;
    notAfter: string | null;
  } | null;
  tsaUrl: string | null;
  hasTsaHeader: boolean;
  compress: boolean;
  ingestSigned: boolean;
  updatedAt: string;
  state: "pending" | "active" | "failed" | "off";
  loadedAt: string | null;
  loadError: string | null;
  keyProtection: string | null;
  timeStampsMissed: number;
  request: {
    subject: { country?: string; organization?: string; commonName?: string; organizationalUnit?: string } | null;
    requestedAt: string;
    state: "pending" | "ready" | "failed";
    pem: string | null;
    error: string | null;
  } | null;
  testChain: { pending: boolean; error: string | null };
  selfTest: { state: "never" | "pending" | "done" | "failed"; error: string | null; files: Sample[] };
}
export interface Sample {
  format:
    "png" | "jpeg" | "mp4" | "mp3" | "wav" | "pdf" | "png-upload" | "jpeg-derived" | "m4a" | "mp4-cut" | "mp3-cut";
  mediaType: string;
  hasFile: boolean;
  bytes: number;
  outcome: string | null;
  state: "none" | "trusted" | "unrecognised" | "invalid" | null;
  signer: string | null;
  saysAi: boolean | null;
  timeStamped: boolean | null;
  version: string | null;
  error: string | null;
  madeAt: string;
}
export const load = () => api<{ settings: Settings | null }>("/content-credentials").then((r) => r.settings);

export type Kind =
  "cover" | "slide" | "avatarVideo" | "lessonAudio" | "narration" | "readAloud" | "upload" | "derived" | "selfTest";
export type Came = "none" | "trusted" | "unrecognised" | "invalid";
export type Outcome =
  "ours" | "provider" | "provider-unrecognised" | "provider-invalid" | "unchecked" | "none" | "refused";
export interface LogGroup {
  kind: Kind;
  generator: string;
  mediaType: string | null;
  cameState: Came | null;
  cameSigner: string | null;
  cameAi: boolean | null;
  outcome: Outcome;
  files: number;
  last: string;
  reason: string | null;
}
export interface LogLine extends Omit<LogGroup, "files" | "last"> {
  at: string;
  bytes: number;
  mode: string;
  keySource: string;
}
export interface Log {
  available: boolean;
  lastSigned: string | null;
  refused24h: number;
  groups: LogGroup[];
  recent: LogLine[];
}
export const loadLog = () => api<Log>("/content-credentials/log");
export const moment = (iso: string) =>
  format(iso, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const size = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} kB`;
/** What a file came with, in words. */
export function came(l: { cameState: Came | null; cameSigner: string | null; cameAi: boolean | null }): string {
  const state = l.cameState ?? "unread";
  const text = t(`contentCredentials.came.${state}`, { signer: l.cameSigner ?? "?" });
  return (state === "trusted" || state === "unrecognised") && l.cameAi === false
    ? text + t("contentCredentials.cameNoAi")
    : text;
}
export const tone = (outcome: Outcome) =>
  outcome === "ours" || outcome === "provider"
    ? "text-emerald-800"
    : outcome === "refused" || outcome === "provider-invalid"
      ? "text-red-800"
      : "text-amber-800";
export const day = (iso: string) => date(iso, { day: "numeric", month: "short", year: "numeric" });
/** What the server says is wrong, as it says it; a generic text otherwise. */
export const why = (err: unknown) =>
  err instanceof ApiError && err.code === "credentials_invalid" && err.detail
    ? err.detail
    : errorText(err instanceof ApiError ? err.code : "error");
export const ASCII = "[\\x20-\\x7E]+";
export type Act = (run: () => Promise<unknown>) => Promise<unknown>;
