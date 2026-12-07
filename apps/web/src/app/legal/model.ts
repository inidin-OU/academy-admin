/** What the legal texts page reads from the API, its languages, and the summary line of each document. */
import { when } from "@/components/shell";
import { t } from "@/lib/i18n";

/** The platform's legal documents, in the order the page shows them. */
export const KEYS = [
  "imprint",
  "terms",
  "sales",
  "privacy",
  "withdrawal",
  "cookies",
  "acceptableUse",
  "disclaimer",
] as const;
/** One of the platform's legal documents. */
export type Key = (typeof KEYS)[number];
/** The languages the platform is used in: offered as main language and as DeepL targets. */
export const LANGUAGES = ["en", "de", "fr", "es", "it", "et"] as const;

/** What the console last fetched of a Termly document (the portal's ADR 0275). */
export interface FetchStatus {
  checkedAt: string | null;
  error: string | null;
  text: {
    name: string;
    version: number | null;
    releasedAt: string | null;
    fetchedAt: string;
    checkedAt: string;
    length: number;
  } | null;
}
/** A document's source as saved: Termly with its id and sync, or own texts with their main language. */
export interface Setting {
  source: "termly" | "own";
  termlyId: string | null;
  sync: boolean;
  defaultLanguage: string;
}
/** One own text of a document in one language, without its Markdown. */
export interface OwnTextRow {
  language: string;
  title: string | null;
  translatedFrom: string | null;
  updatedAt: string;
  length: number;
}
/** How fetching one Termly document went. */
export interface Outcome {
  key: string;
  ok: boolean;
  changed?: boolean;
  error?: string;
}
/** What the page reads: every document's source, last fetch and own texts, and whether DeepL is set up. */
export interface LegalView {
  documents: Partial<Record<Key, Setting>>;
  status: Partial<Record<Key, FetchStatus>>;
  texts: Partial<Record<Key, OwnTextRow[]>>;
  deepl: boolean;
  outcome?: Outcome[];
}

/** The page's act from useData: runs a call with the busy state and reads the page again. */
export type Act = <R>(fn: () => Promise<R>) => Promise<R | undefined>;
/** The page's reload from useData. */
export type Reload = () => Promise<void>;

/** An own text open in the editor. */
export interface Editing {
  language: string;
  title: string;
  markdown: string;
}

/** A language's English name, or its code where the browser has none. */
export const languageName = (code: string) => {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
};
/** A language's name with its code. */
export const languageLabel = (code: string) => `${languageName(code)} (${code})`;

/** A document's one-line summary: its source, and for Termly the last fetch, for own texts the languages. */
export function summary(doc: Key, data: LegalView): { meta: string; tone: "default" | "warn" | "danger" } {
  const setting = data.documents[doc];
  if (!setting)
    return { meta: t("legal.source.none"), tone: doc === "imprint" || doc === "privacy" ? "warn" : "default" };
  if (setting.source === "termly") {
    const status = data.status[doc];
    const fetch = status?.error
      ? t("legal.meta.fetchFailed", { at: when(status.checkedAt) })
      : status?.text
        ? t("legal.meta.fetched", { at: when(status.checkedAt ?? status.text.checkedAt) })
        : t("legal.meta.notFetched");
    return {
      meta: `${t("legal.source.termly")} · ${setting.sync ? t("legal.meta.synced") : t("legal.meta.notSynced")} · ${fetch}`,
      tone: status?.error ? "danger" : "default",
    };
  }
  const rows = data.texts[doc] ?? [];
  return {
    meta: `${t("legal.source.own")} · ${t("legal.meta.languages", { n: rows.length })}${rows.length ? ` (${rows.map((r) => r.language).join(", ")})` : ""} · ${t("legal.meta.main", { language: languageName(setting.defaultLanguage) })}`,
    tone: rows.length ? "default" : "warn",
  };
}
