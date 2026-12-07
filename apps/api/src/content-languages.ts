/**
 * The languages the platform has for content: the portal's `preparedLocales` with their names and
 * DeepL codes (its packages/contracts/src/languages.ts, kept in step; its migration 0295 holds the
 * same list in the database's checks, which test/content-languages.test.ts compares with
 * db/core-schema.sql). Irish and Maltese are left out there on purpose. A language without a DeepL
 * code can still hold a text written by hand; DeepL is not asked for it.
 */
export const CONTENT_LANGUAGES = [
  "en",
  "de",
  "fr",
  "es",
  "it",
  "nl",
  "pl",
  "pt",
  "ro",
  "hu",
  "bg",
  "hr",
  "cs",
  "da",
  "fi",
  "el",
  "lv",
  "sk",
  "sl",
  "sv",
  "et",
  "lt",
] as const;
export type ContentLanguage = (typeof CONTENT_LANGUAGES)[number];

/** The English name, and DeepL's target code ("en" is British English, "pt" European Portuguese). */
export const LANGUAGE_INFO: Record<ContentLanguage, { english: string; deepl: string }> = {
  en: { english: "English", deepl: "EN-GB" },
  de: { english: "German", deepl: "DE" },
  fr: { english: "French", deepl: "FR" },
  es: { english: "Spanish", deepl: "ES" },
  it: { english: "Italian", deepl: "IT" },
  nl: { english: "Dutch", deepl: "NL" },
  pl: { english: "Polish", deepl: "PL" },
  pt: { english: "Portuguese", deepl: "PT-PT" },
  ro: { english: "Romanian", deepl: "RO" },
  hu: { english: "Hungarian", deepl: "HU" },
  bg: { english: "Bulgarian", deepl: "BG" },
  hr: { english: "Croatian", deepl: "HR" },
  cs: { english: "Czech", deepl: "CS" },
  da: { english: "Danish", deepl: "DA" },
  fi: { english: "Finnish", deepl: "FI" },
  el: { english: "Greek", deepl: "EL" },
  lv: { english: "Latvian", deepl: "LV" },
  sk: { english: "Slovak", deepl: "SK" },
  sl: { english: "Slovenian", deepl: "SL" },
  sv: { english: "Swedish", deepl: "SV" },
  et: { english: "Estonian", deepl: "ET" },
  lt: { english: "Lithuanian", deepl: "LT" },
};

const known = (code: string): code is ContentLanguage => (CONTENT_LANGUAGES as readonly string[]).includes(code);

/** DeepL's target code for a language, or null when DeepL doesn't translate into it. */
export const deeplTarget = (code: string): string | null => (known(code) ? LANGUAGE_INFO[code].deepl : null);
/** DeepL's source code: the language without its variant ("EN", "PT"). */
export const deeplSource = (code: string): string | null => (known(code) ? code.toUpperCase() : null);

/** A language's English name; one outside the list by `Intl`, else its code. */
export function languageName(code: string): string {
  if (known(code)) return LANGUAGE_INFO[code].english;
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}
