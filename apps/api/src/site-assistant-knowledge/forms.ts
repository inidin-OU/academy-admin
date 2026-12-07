/**
 * The forms, limits and refusals of the website assistant's knowledge routes, and the readers of what the site
 * stores as JSON (translations, the sources a test question found). Kept apart from the routes.
 */
import { z } from "zod";
import { AuthError } from "../auth.js";
import { LOCALES } from "../site-assistant.js";

/** The site's own sources, switched on or off as a whole. */
export const BUILTIN = ["pages", "handbooks", "company", "prices"] as const;
/** The site's role the console writes the assistant's tables as. */
export const EDITOR = "academy_site_assistant_editor";
/** How many websites, links, memories, pinned memories and test questions an hour the site takes. */
export const LIMITS = { domains: 20, links: 50, memory: 500, pinned: 10, trialsPerHour: 30 } as const;
/** The days the counts per source cover on the page. */
export const USE_DAYS = 30;

/** A zod error in one line: the first five issues with their fields. */
export const issues = (err: z.ZodError) =>
  err.issues
    .slice(0, 5)
    .map((i) => `${i.path.map(String).join(".") || "body"}: ${i.message}`)
    .join("; ");
/** A refusal of what was sent, with the issues in plain words. */
export const bad = (message: string) => new AuthError(400, "validation_failed", message);
/** A refusal at one of the LIMITS. */
export const limit = (message: string) => new AuthError(409, "site_assistant_limit", message);
/** The site not yet deployed with its migration 0012: no tables, or no rights on them. */
export const missing = (err: unknown) =>
  ["42P01", "3F000", "42501", "22023"].includes((err as { code?: string }).code ?? "");
/** Refuses with "deploy the website first" when its tables or rights are missing; anything else goes on. */
export const notYet = (err: unknown): never => {
  if (missing(err))
    throw new AuthError(
      409,
      "site_knowledge_outdated",
      "deploy the website with its migration 0012 first: it keeps the assistant's sources",
    );
  throw err;
};

/** An own website's host name, as links may be on it. */
export const host = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/,
    "a host name such as example.com, without https:// or a path",
  );
const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .refine((u) => {
    try {
      const url = new URL(u);
      return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        (!url.port || url.port === "443") &&
        !/^[\d.]+$|^\[/.test(url.hostname)
      );
    } catch {
      return false;
    }
  }, "an https address of a page, e.g. https://docs.example.com/manage")
  .transform((u) => {
    const url = new URL(u);
    url.hash = "";
    return url.href;
  });
const pageLink = z
  .string()
  .trim()
  .max(500)
  .regex(/^(\/\S*|https:\/\/\S+)$/, "a path of the site (/pricing) or an https address");
/** Who changed something, as the site's tables keep it: the name, cut to 200 characters. */
export const by = (name: string) => name.slice(0, 200);

/** A link the site reads as a source: the address, a title, whether it follows subpages and how far. */
export const LinkBody = z.object({
  url: httpsUrl,
  title: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((t) => t || null),
  subpages: z.boolean().default(false),
  maxPages: z.number().int().min(1).max(200).default(20),
  enabled: z.boolean().default(true),
});
/** A memory: a question in one of the site's languages, the answer, a link, pinned and switched on or not. */
export const MemoryBody = z.object({
  language: z.enum(LOCALES),
  question: z.string().trim().min(3).max(500),
  answer: z.string().trim().min(1).max(4000),
  link: pageLink
    .optional()
    .or(z.literal(""))
    .transform((l) => l || null),
  pinned: z.boolean().default(false),
  enabled: z.boolean().default(true),
});
/** A test question the site answers, in a language, with or without the answer. */
export const TrialBody = z.object({
  question: z.string().trim().min(1).max(1000),
  locale: z.enum(LOCALES),
  withAnswer: z.boolean().default(true),
});
/** A route's id parameter. */
export const Id = z.object({ id: z.uuid() });

/** A memory's question and answer in the site's other languages. */
export type Translations = Partial<Record<(typeof LOCALES)[number], { question: string; answer: string }>>;
/** How DeepL writes in each language: informal, as the assistant speaks (du, tu, tú, sina). */
export const INFORMAL = "prefer_less" as const;

const Wording = z.object({ question: z.string().max(1000), answer: z.string().max(8000) });
/** The translations that read well, by language. */
export function readTranslations(raw: unknown): Translations {
  const out: Translations = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const locale of LOCALES) {
    const w = Wording.safeParse((raw as Record<string, unknown>)[locale]);
    if (w.success) out[locale] = w.data;
  }
  return out;
}

const Found = z.object({
  source: z.string().max(120),
  title: z.string().max(200),
  url: z.string().max(500),
  used: z.boolean(),
  memory: z.boolean().optional(),
});
/** The sources a test question found, as far as they read well (at most 30). */
export function readFound(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 30)
    .map((f) => Found.safeParse(f))
    .filter((f) => f.success)
    .map((f) => f.data!);
}
