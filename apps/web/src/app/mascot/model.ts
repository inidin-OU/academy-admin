/** The mascot page's data as the API sends it, and the helpers its parts share to send files and texts. */
import { api } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";
import { base64 } from "@/lib/mascot";
import { type Translation } from "@/components/texts-per-language";
import { type Language, type TextOrigin } from "@/lib/texts-per-language";

/** The groups the portal sorts its slots into, as the pictures tab folds them. */
export type Group = "emoji" | "pose" | "role" | "portrait" | "symbol";
/** One speech loop of the live set: its video, its mouth sprite and the timing of its frames. */
export interface Loop {
  variant: string;
  size: number;
  webm: string;
  sprite: string;
  columns: number;
  rows: number;
  frames: { ms: number; mouth: number }[];
}

/** The mascot as the API shows it: the names, the live set, a set on its way, the limits and the portal's slots. */
export interface View {
  mascot: { name: string; spokenName: string; updatedAt: string } | null;
  live: {
    version: string;
    stillScale: number;
    slots: string[];
    languages: string[];
    speech: string[];
    files: { name: string; contentType: string; byteSize: number }[];
    bytes: number;
    previews: Record<string, string | null>;
    alt: Record<string, Record<string, string>>;
    altOrigin: Record<string, TextOrigin>;
    loops: Loop[];
    persona: { about: Record<string, string>; origin?: TextOrigin } | null;
  } | null;
  pending: { version: string; draft: boolean; files: number; present: number; missing: string[] } | null;
  limits: { about: number; alt: number };
  registry: {
    slots: { key: string; group: Group; sizes: number[]; scale: number; png: number[]; fallbacks: string[] }[];
    speech: string[];
    languages: Language[];
  };
  /** Whether the platform's DeepL key is there (AI → DeepL). */
  deepl: boolean;
}

/** A file the build script's manifest.json names. */
export interface ManifestFile {
  path: string;
}
/** How sending one file went: its name, and the API's message when it failed. */
export type Outcome = { name: string; ok: boolean; message?: string };
/** The page's `act`: runs a change, shows its error and loads the page again. */
export type Act = (run: () => Promise<unknown>) => Promise<unknown>;

/** The slot groups in the order the pictures tab shows them. */
export const GROUPS: Group[] = ["emoji", "pose", "role", "portrait", "symbol"];
/** A language outside the platform's list (an old text), by its English name. */
export const otherName = (code: string) => {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
};
/** The platform's DeepL, from the console's server: nothing is stored until the person saves. */
export const translate = (kind: "about" | "alt") => (from: string, text: string, to: string[]) =>
  api<Translation>("/mascot/translate", { kind, from, text, to });
/** A file of the live set, with its version in the address so a new set is not served from the cache. */
export const fileUrl = (view: View, name: string) =>
  `/api/mascot/files/${encodeURIComponent(name)}?v=${view.live?.version ?? ""}`;

/** Sends raw bytes (a picture) or JSON (a speech loop) to the API; the API's own message on failure. */
export async function send(
  path: string,
  method: "PUT" | "POST",
  body: Blob | object,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const raw = body instanceof Blob;
    const res = await fetch(`/api${path}`, {
      method,
      body: raw ? body : JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": raw ? "application/octet-stream" : "application/json" },
    });
    if (res.ok) return { ok: true };
    // swallow-ok: an answer without a JSON body; its status says what failed
    const data = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
    return { ok: false, message: data?.message ?? errorText(data?.error ?? "error") };
  } catch {
    return { ok: false, message: errorText("network") };
  }
}

/** A speech loop's request from its three files. */
export async function speechBody(files: { webm: File; sprite: File; timing: File }): Promise<object | string> {
  let timing: unknown;
  try {
    timing = JSON.parse(await files.timing.text());
  } catch {
    return t("mascot.badTiming");
  }
  return { timing, webm: await base64(files.webm), sprite: await base64(files.sprite) };
}
