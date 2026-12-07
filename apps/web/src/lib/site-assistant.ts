/**
 * The website assistant's settings as the API shows them (apps/api/src/site-assistant.ts) and the
 * page's draft of them: numbers as typed, turned into the site's entries on save. The API checks
 * them with the site's rules; the page only offers the fields that fit each entry.
 */
export const VENDORS = ["anthropic", "openai", "mistral", "openai-compatible"] as const;
export type Vendor = (typeof VENDORS)[number];
export const LOCALES = ["en", "de", "fr", "es", "it", "et"] as const;
export type Locale = (typeof LOCALES)[number];
export const REASONING = ["none", "minimal", "low", "medium", "high"] as const;
export const TASKS = ["chat", "transcription", "speech", "realtime"] as const;
export type Task = (typeof TASKS)[number];
/** At most per task; chat needs at least one. */
export const MAX_ENTRIES = 5;

export interface ChatEntry {
  connection: string;
  model: string;
  price: { in: number; out: number; cacheRead?: number };
  fallbacks?: "default";
  reasoning?: (typeof REASONING)[number];
}
export interface TranscriptionEntry {
  connection: string;
  model: string;
  price: { minute: number };
}
export interface SpeechEntry {
  connection: string;
  model: string;
  voice?: string;
  voices?: Partial<Record<Locale, string>>;
  price: { millionChars: number } | { in: number; out: number };
}
/** Live recognition: OpenAI or Mistral only, euro per minute; the site's relay talks to the provider, never the browser. */
export interface RealtimeEntry {
  connection: string;
  model: string;
  price: { minute: number };
}
export interface Tasks {
  chat: ChatEntry[];
  transcription: TranscriptionEntry[];
  speech: SpeechEntry[];
  realtime?: RealtimeEntry[];
}

export interface Connection {
  name: string;
  vendor: Vendor;
  url: string | null;
  keyHint: string | null;
  hasKey: boolean;
  updatedAt: string;
}
export interface SiteAssistantView {
  available: boolean;
  sealKey: { fingerprint: string; updatedAt: string } | null;
  settings: {
    enabled: boolean;
    voice: boolean;
    dailyBudgetCents: number;
    tasks: Tasks;
    updatedAt: string;
    updatedBy: string | null;
  } | null;
  connections: Connection[];
  problems: string[];
}

/** One entry of any task as the page edits it: every field a string, the ones a task doesn't use left empty. */
export interface DraftEntry {
  connection: string;
  model: string;
  in: string;
  out: string;
  cacheRead: string;
  minute: string;
  millionChars: string;
  reasoning: string;
  fallbacks: boolean;
  voice: string;
  voices: Record<Locale, string>;
}
export interface Draft {
  enabled: boolean;
  voice: boolean;
  budgetEuro: string;
  tasks: Record<Task, DraftEntry[]>;
}

const noVoices = (): Record<Locale, string> => ({ en: "", de: "", fr: "", es: "", it: "", et: "" });
export const emptyEntry = (connection = ""): DraftEntry => ({
  connection,
  model: "",
  in: "",
  out: "",
  cacheRead: "",
  minute: "",
  millionChars: "",
  reasoning: "",
  fallbacks: false,
  voice: "",
  voices: noVoices(),
});
const str = (n: number | undefined) => (n === undefined ? "" : String(n));

/** Whether a speech model speaks over OpenAI's Realtime API (gpt-realtime-…), priced in tokens, as the site decides it. */
export const speaksRealtime = (vendor: Vendor | undefined, model: string) =>
  vendor === "openai" && model.trim().startsWith("gpt-realtime");

/** Cents as euro for the field (5.00 for 500). */
export const euroOf = (cents: number) => (cents / 100).toFixed(2);
/** The field's euro as cents; NaN when it isn't a number (the API says so). */
export const centsOf = (euro: string) => {
  const t = euro.trim().replace(",", ".");
  return t === "" ? Number.NaN : Math.round(Number(t) * 100);
};

export function draftOf(view: SiteAssistantView): Draft {
  const s = view.settings;
  const tasks = s?.tasks ?? { chat: [], transcription: [], speech: [], realtime: [] };
  return {
    enabled: s?.enabled ?? false,
    voice: s?.voice ?? false,
    budgetEuro: euroOf(s?.dailyBudgetCents ?? 500),
    tasks: {
      chat: tasks.chat.map((e) => ({
        ...emptyEntry(e.connection),
        model: e.model,
        in: str(e.price.in),
        out: str(e.price.out),
        cacheRead: str(e.price.cacheRead),
        reasoning: e.reasoning ?? "",
        fallbacks: e.fallbacks === "default",
      })),
      transcription: tasks.transcription.map((e) => ({
        ...emptyEntry(e.connection),
        model: e.model,
        minute: str(e.price.minute),
      })),
      realtime: (tasks.realtime ?? []).map((e) => ({
        ...emptyEntry(e.connection),
        model: e.model,
        minute: str(e.price.minute),
      })),
      speech: tasks.speech.map((e) => ({
        ...emptyEntry(e.connection),
        model: e.model,
        voice: e.voice ?? "",
        voices: { ...noVoices(), ...e.voices },
        ...("millionChars" in e.price
          ? { millionChars: str(e.price.millionChars) }
          : { in: str(e.price.in), out: str(e.price.out) }),
      })),
    },
  };
}

/** A price as typed: left out when empty, so the API names the missing field. */
const num = (s: string): number | undefined => {
  const t = s.trim().replace(",", ".");
  return t === "" ? undefined : Number(t);
};

/** The draft as the API's request: only the fields each entry's task and vendor take. */
export function settingsOf(draft: Draft, vendors: ReadonlyMap<string, Vendor>) {
  const base = (e: DraftEntry) => ({ connection: e.connection, model: e.model.trim() });
  const chat = draft.tasks.chat.map((e) => {
    const vendor = vendors.get(e.connection);
    const cacheRead = num(e.cacheRead);
    return {
      ...base(e),
      price: { in: num(e.in), out: num(e.out), ...(cacheRead === undefined ? {} : { cacheRead }) },
      ...(vendor === "openai" && e.reasoning ? { reasoning: e.reasoning } : {}),
      ...(vendor === "anthropic" && e.fallbacks ? { fallbacks: "default" } : {}),
    };
  });
  const transcription = draft.tasks.transcription.map((e) => ({ ...base(e), price: { minute: num(e.minute) } }));
  const realtime = draft.tasks.realtime.map((e) => ({ ...base(e), price: { minute: num(e.minute) } }));
  const speech = draft.tasks.speech.map((e) => {
    const voices = Object.fromEntries(
      Object.entries(e.voices)
        .map(([k, v]) => [k, v.trim()])
        .filter(([, v]) => v),
    );
    return {
      ...base(e),
      ...(e.voice.trim() ? { voice: e.voice.trim() } : {}),
      ...(Object.keys(voices).length ? { voices } : {}),
      price: speaksRealtime(vendors.get(e.connection), e.model)
        ? { in: num(e.in), out: num(e.out) }
        : { millionChars: num(e.millionChars) },
    };
  });
  return {
    enabled: draft.enabled,
    voice: draft.voice,
    dailyBudgetCents: centsOf(draft.budgetEuro),
    tasks: { chat, transcription, speech, realtime },
  };
}

/** A model to choose for a task, with its list price in the site's units (apps/api/src/model-catalog.ts). */
export interface Offer {
  model: string;
  price: { in?: number; out?: number; cacheRead?: number; minute?: number; millionChars?: number };
  reasoning?: true;
  deprecation?: string;
  successor?: string;
}
export type Offers = Record<Task, Partial<Record<Vendor, Offer[]>>>;
export interface ModelsView {
  checkedAt: string | null;
  offers: Offers;
}

/** The models offered for a task on a provider: none for an own server (it has no public list). */
export const offersOf = (models: ModelsView | null, task: Task, vendor: Vendor | undefined): Offer[] =>
  (vendor && vendor !== "openai-compatible" && models?.offers[task]?.[vendor]) || [];

/** The entry with the chosen model and its list prices; a price the list doesn't give is left empty, never the last model's. */
export function withOffer(e: DraftEntry, task: Task, offer: Offer, vendor: Vendor | undefined): DraftEntry {
  const p = offer.price;
  const s = (n: number | undefined) => (n === undefined ? "" : String(n));
  const next = { ...e, model: offer.model };
  if (task === "chat") return { ...next, in: s(p.in), out: s(p.out), cacheRead: s(p.cacheRead) };
  if (task === "speech")
    return speaksRealtime(vendor, offer.model)
      ? { ...next, in: s(p.in), out: s(p.out), millionChars: "" }
      : { ...next, millionChars: s(p.millionChars), in: "", out: "" };
  return { ...next, minute: s(p.minute) };
}

/** An entry moved up (-1) or down (1) in its list; the list unchanged at its ends. */
export function moved<T>(list: readonly T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return [...list];
  const out = [...list];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

// ── Knowledge and test questions (apps/api/src/site-assistant-knowledge.ts, the site's migration 0012) ──

export const BUILTIN = ["pages", "handbooks", "company", "prices"] as const;
export type BuiltinKey = (typeof BUILTIN)[number];
export interface Wording {
  question: string;
  answer: string;
}
export interface LinkState {
  current: boolean;
  readAt: string | null;
  pages: number;
  parts: number;
  skipped: number;
  error: string | null;
}
export interface KnowledgeLink {
  id: string;
  url: string;
  title: string | null;
  subpages: boolean;
  maxPages: number;
  enabled: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
  uses: number | null;
  state: LinkState | null;
}
export interface MemoryEntry {
  id: string;
  language: Locale;
  question: string;
  answer: string;
  link: string | null;
  pinned: boolean;
  enabled: boolean;
  translations: Partial<Record<Locale, Wording>>;
  translatedAt: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  uses: number | null;
}
export interface KnowledgeView {
  available: boolean;
  deepl?: boolean;
  useDays?: number;
  limits?: { domains: number; links: number; memory: number; pinned: number; trialsPerHour: number };
  builtin?: {
    key: BuiltinKey;
    enabled: boolean;
    updatedAt: string | null;
    updatedBy: string | null;
    uses: number | null;
  }[];
  domains?: { host: string; note: string | null; updatedAt: string; updatedBy: string | null }[];
  links?: KnowledgeLink[];
  memory?: MemoryEntry[];
  /** After saving a memory: the languages DeepL didn't translate (or deepl_not_configured). */
  untranslated?: string[];
}
export interface Found {
  source: string;
  title: string;
  url: string;
  used: boolean;
  memory?: boolean;
}
export interface Trial {
  id: string;
  question: string;
  locale: Locale;
  withAnswer: boolean;
  requestedBy: string | null;
  requestedAt: string;
  state: "waiting" | "working" | "done" | "failed";
  doneAt: string | null;
  found: Found[];
  topic: string | null;
  answer: string | null;
  model: string | null;
  error: string | null;
}

/** What a found source is, for the page: one of the site's own, a link or a memory. */
export function sourceKind(source: string): "builtin" | "link" | "memory" {
  return source.startsWith("link:") ? "link" : source.startsWith("memory:") ? "memory" : "builtin";
}
