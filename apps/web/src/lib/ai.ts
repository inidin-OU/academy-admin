import { t } from "./i18n";

/** The AI set-up's words, as the console's API (ai-catalog.ts) and the portal's contracts use them. */
export const AI_VENDORS = ["anthropic", "openai", "mistral", "gemini", "compatible", "azure", "elevenlabs"] as const;
export type AiVendor = (typeof AI_VENDORS)[number];
/** A vendor of speech only, without language models: Azure AI Speech and ElevenLabs (the portal's speechOnly, its ADR 0436). */
export const speechOnly = (vendor: AiVendor): vendor is "azure" | "elevenlabs" =>
  vendor === "azure" || vendor === "elevenlabs";
export const MODEL_KINDS = ["chat", "embeddings", "transcription", "speech", "pronunciation", "voice"] as const;
export type ModelKind = (typeof MODEL_KINDS)[number];
export const MODEL_ROLES = [
  "reasoning",
  "standard",
  "fast",
  "embeddings",
  "transcription",
  "speech",
  "pronunciation",
  "voice",
] as const;
export type ModelRole = (typeof MODEL_ROLES)[number];
type ChatRole = "reasoning" | "standard" | "fast";

export const roleKind = (role: ModelRole): ModelKind =>
  role === "reasoning" || role === "standard" || role === "fast" ? "chat" : role;
export const isText = (role: ModelRole): role is ChatRole => roleKind(role) === "chat";

/** Who offers what besides language models. */
export const vendorOffers = (vendor: AiVendor, kind: ModelKind): boolean => {
  if (vendor === "azure") return kind === "transcription" || kind === "speech" || kind === "pronunciation";
  if (vendor === "elevenlabs") return kind === "transcription" || kind === "speech";
  if (kind === "pronunciation") return false;
  if (kind === "voice") return vendor === "openai";
  return kind === "chat" || vendor === "openai" || vendor === "mistral" || vendor === "compatible";
};

export const ROLE_STANDINS: Record<ChatRole, ChatRole[]> = {
  reasoning: ["reasoning", "standard", "fast"],
  standard: ["standard", "reasoning", "fast"],
  fast: ["fast", "standard", "reasoning"],
};

export const PURPOSES = [
  "chat.default",
  "chat.companion",
  "chat.memory",
  "chat.practice",
  "chat.flashcards",
  "chat.translate",
  "chat.safety",
  "chat.knowledge",
  "chat.knowledge_answer",
  "chat.course",
  "chat.assist",
  "chat.canvas",
  "chat.studio.plan",
  "chat.studio.draft",
  "chat.studio.check",
  "chat.studio.second_check",
  "chat.studio.third_check",
  "chat.studio.blocks",
  "chat.studio.block_check",
  "embeddings",
  "transcription.media",
  "transcription.live",
  "transcription.dictation",
  "transcription.dialog",
  "transcription.realtime",
  "speech.narration",
  "speech.companion",
  "speech.assistant",
  "speech.lesson",
  "pronunciation.assess",
  "voice.agent",
  "lab.workplace",
] as const;
export type Purpose = (typeof PURPOSES)[number];

export const PURPOSE_ROLE: Record<Purpose, ModelRole> = {
  "chat.default": "standard",
  "chat.companion": "standard",
  "chat.memory": "fast",
  "chat.practice": "standard",
  "chat.flashcards": "fast",
  "chat.translate": "fast",
  "chat.safety": "fast",
  "chat.knowledge": "standard",
  "chat.knowledge_answer": "standard",
  "chat.course": "reasoning",
  "chat.assist": "standard",
  "chat.canvas": "standard",
  "chat.studio.plan": "reasoning",
  "chat.studio.draft": "fast",
  "chat.studio.check": "reasoning",
  "chat.studio.second_check": "reasoning",
  "chat.studio.third_check": "reasoning",
  "chat.studio.blocks": "standard",
  "chat.studio.block_check": "reasoning",
  embeddings: "embeddings",
  "transcription.media": "transcription",
  "transcription.live": "transcription",
  "transcription.dictation": "transcription",
  "transcription.dialog": "transcription",
  "transcription.realtime": "transcription",
  "speech.narration": "speech",
  "speech.companion": "speech",
  "speech.assistant": "speech",
  "speech.lesson": "speech",
  "pronunciation.assess": "pronunciation",
  "voice.agent": "voice",
  "lab.workplace": "standard",
};

/** Whose providers a task without its own takes. */
export const PURPOSE_DEFAULT: Partial<Record<Purpose, Purpose>> = {
  ...Object.fromEntries(
    PURPOSES.filter((p) => /^(chat|lab)\./.test(p) && p !== "chat.default").map((p) => [p, "chat.default"]),
  ),
  // Answers from an organisation's knowledge take the companion's providers while they have none (portal ADR 0509).
  "chat.knowledge_answer": "chat.companion",
  "transcription.live": "transcription.media",
  "transcription.dictation": "transcription.media",
  "transcription.dialog": "transcription.dictation",
  "speech.companion": "speech.narration",
  "speech.assistant": "speech.companion",
  "speech.lesson": "speech.narration",
};

export function purposeSource(purpose: Purpose, has: (p: Purpose) => boolean): Purpose | null {
  for (let p: Purpose | undefined = purpose; p; p = PURPOSE_DEFAULT[p]) if (has(p)) return p;
  return null;
}

export const SINGLE_PROVIDER: readonly Purpose[] = ["embeddings", "speech.narration"];
export const MAX_ROUTE_MODELS = 5;

export const SPEECH_MOODS: Partial<Record<Purpose, string[]>> = {
  "speech.narration": ["confident", "calm", "neutral"],
  "speech.companion": ["warm", "cheerful", "happy", "neutral"],
  "speech.assistant": ["calm", "neutral"],
  "speech.lesson": ["calm", "neutral"],
};

export function mistralReadsNewerVoices(model: string): boolean | null {
  const m = model.toLowerCase();
  if (/tts-3|tts-v3|-3-\d|-3$/.test(m)) return true;
  if (/latest/.test(m)) return null;
  return false;
}

export function voicesForModel<V extends { moods?: string[] }>(
  vendor: AiVendor,
  model: string | null,
  voices: V[],
): V[] {
  if (vendor !== "mistral" || !model || mistralReadsNewerVoices(model) !== false) return voices;
  return voices.filter((v) => v.moods?.length);
}

/**
 * How hard a language model thinks (portal ADR 0416): per model, and per task above it. Higher costs
 * more tokens and time. Anthropic takes it as its effort, OpenAI's reasoning models as their
 * reasoning effort (no level above high); the other providers ignore it.
 */
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];
/** The portal's AI_EFFORT where neither the task nor the model sets one (OpenAI then keeps its own default, also medium). */
export const PLATFORM_EFFORT: Effort = "medium";
export const takesEffort = (vendor: AiVendor) => vendor === "anthropic" || vendor === "openai";
/** What OpenAI is sent: it knows no level above high. */
export const sentEffort = (vendor: AiVendor, level: Effort): Effort =>
  vendor === "openai" && (level === "xhigh" || level === "max") ? "high" : level;
export type TaskEfforts = Partial<Record<Purpose, Effort>>;

export interface ModelView {
  id: string;
  connectionId: string;
  role: ModelRole;
  kind: ModelKind;
  model: string;
  inputPrice: number | null;
  outputPrice: number | null;
  voice: string | null;
  effort: Effort | null;
  /** Euros per million cached input tokens, read and written (portal ADR 0418); null: the provider's share of the input price. */
  cacheReadPrice: number | null;
  cacheWritePrice: number | null;
}
export interface ConnectionView {
  id: string;
  name: string;
  vendor: AiVendor;
  keyHint: string | null;
  endpoint: string | null;
  monthlyBudget: number | null;
  spentThisMonth: number;
  checkedAt: string | null;
  checkError: string | null;
  updatedAt: string;
  models: Partial<Record<ModelRole, ModelView>>;
}
export type Routes = Partial<Record<Purpose, string[]>>;
export interface SetupView {
  enabled: boolean;
  connections: ConnectionView[];
  routes: Routes;
  efforts: TaskEfforts;
}
export interface ModelOption {
  id: string;
  label?: string;
  created?: string;
}
export interface ModelList {
  models: ModelOption[];
  listed: boolean;
}
/** `own`: made from a real person's recording (ElevenLabs' cloned and professional ones, the portal's ADR 0315). */
export interface VoiceOption {
  id: string;
  label?: string;
  languages?: string[];
  moods?: string[];
  tags?: boolean;
  own?: boolean;
}
export interface VoiceList {
  voices: VoiceOption[];
  listed: boolean;
}

/** A voice as the voice list shows it: its name, languages, moods, and whether it is an own voice. */
export const voiceText = (v: VoiceOption): string =>
  [
    v.label ?? v.id,
    v.own ? t("ai.providers.voiceOwn") : null,
    v.languages?.length ? v.languages.join(", ") : null,
    v.moods?.length ? t("ai.providers.voiceMoods", { moods: v.moods.join(", ") }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
export interface UsageRow {
  connectionId: string;
  model: string;
  purpose: string | null;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  seconds: number;
  characters: number;
  costEur: number;
  lastAt: string;
}
export interface UsageView {
  days: number;
  since: string;
  /** The first day counted, in the platform's calendar, and the platform's zone (ADR 0021, addendum Z7). */
  sinceDay: string;
  timeZone: string;
  rows: UsageRow[];
}
/** A model of the platform's chains given up before the one that answered, by reason (portal ADR 0546). */
export interface FallbackRow {
  connectionId: string;
  vendor: string;
  model: string;
  code: string;
  count: number;
  lastAt: string;
}
export interface FallbacksView {
  days: number;
  since: string;
  sinceDay: string;
  calls: number;
  fellBack: number;
  rows: FallbackRow[];
}
export interface SpeechLanguages {
  speech: boolean;
  languages: { code: string; reads: boolean; vendors: AiVendor[] }[];
}

/** The model a provider would use for a task: the one of its role, or for text a stand-in role's. */
export function modelFor(c: ConnectionView, purpose: Purpose): { model: ModelView; standIn: boolean } | null {
  const role = PURPOSE_ROLE[purpose];
  if (!isText(role)) {
    const m = c.models[role];
    return m ? { model: m, standIn: false } : null;
  }
  for (const r of ROLE_STANDINS[role]) {
    const m = c.models[r];
    if (m) return { model: m, standIn: r !== role };
  }
  return null;
}

export const money = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(n);

/**
 * The course factory's checks (portal ADR 0420) keep to the set-up like every task: their own
 * providers, else the ones they inherit, in order. They only leave out the provider whose work they
 * check: the blocks' writer, or the course's planner for its review.
 */
export const FACTORY_PURPOSES: readonly Purpose[] = [
  "chat.studio.block_check",
  "chat.studio.third_check",
  "chat.studio.check",
];
export const CHECKS_AGAINST: Partial<Record<Purpose, Purpose>> = {
  "chat.studio.block_check": "chat.studio.blocks",
  "chat.studio.third_check": "chat.studio.blocks",
  "chat.studio.check": "chat.studio.plan",
};

/**
 * What a task's row shows besides its providers: how many it takes, a speech task's fixed mood, and how its further
 * providers are named. A course factory check lists who may check, not backups: it is a second opinion and leaves out
 * the provider whose work it checks (portal ADR 0181), so what serves it now is always shown under it.
 */
export const taskRowShape = (purpose: Purpose) => ({
  max: SINGLE_PROVIDER.includes(purpose) ? 1 : MAX_ROUTE_MODELS,
  moods: SPEECH_MOODS[purpose],
  ...(FACTORY_PURPOSES.includes(purpose)
    ? ({
        slot: "ai.tasks.checker",
        label: "ai.tasks.checkerLabel",
        add: "ai.tasks.addChecker",
        uses: () => true,
      } as const)
    : ({
        slot: "ai.tasks.backup",
        label: "ai.tasks.backupLabel",
        add: "ai.tasks.addBackup",
        uses: (n: number) => !n,
      } as const)),
});

/** A provider as the factory tells them apart: a vendor once, an own server by its address. */
export const providerKey = (c: Pick<ConnectionView, "vendor" | "endpoint" | "id">) => {
  if (c.vendor !== "compatible") return c.vendor;
  try {
    return `compatible:${c.endpoint ? new URL(c.endpoint).host : c.id}`;
  } catch {
    return `compatible:${c.id}`;
  }
};
/** Price per million tokens for ordering, an answer about a quarter of the prompt; null without a price. */
export const weight = (m: ModelView) =>
  m.inputPrice === null && m.outputPrice === null ? null : (m.inputPrice ?? 0) + (m.outputPrice ?? 0) / 4;

/** The providers that serve a task by the set-up, in order: its own, else those it inherits; with each one's model. */
function serving(connections: ConnectionView[], routes: Routes, purpose: Purpose) {
  const byId = (id: string | undefined) => (id ? connections.find((c) => c.id === id) : undefined);
  const has = (p: Purpose) => (routes[p] ?? []).some((id) => byId(id) && modelFor(byId(id)!, p));
  const source = purposeSource(purpose, has);
  if (!source) return { source: null, list: [] };
  const list = (routes[source] ?? []).flatMap((id) => {
    const c = byId(id);
    const m = c && modelFor(c, purpose);
    return c && m ? [{ connection: c, model: m.model, standIn: m.standIn }] : [];
  });
  return { source, list: SINGLE_PROVIDER.includes(purpose) ? list.slice(0, 1) : list };
}

/** What a factory check takes now (portal ADR 0420): the set-up's first provider other than the one whose work it checks; null when none is left. */
export function factoryPick(
  connections: ConnectionView[],
  routes: Routes,
  purpose: Purpose,
): { connection: ConnectionView; model: ModelView; left: ConnectionView | null } | null {
  const against = CHECKS_AGAINST[purpose];
  const author = against ? (serving(connections, routes, against).list[0]?.connection ?? null) : null;
  const pick = serving(connections, routes, purpose).list.find(
    (s) => !author || providerKey(s.connection) !== providerKey(author),
  );
  return pick ? { connection: pick.connection, model: pick.model, left: author } : null;
}

/**
 * The models' list prices from the price sync (portal ADR 0421: OpenRouter and LiteLLM, in euros at
 * the ECB's rate), by model name: the agreed price of every model the sync found. The one price
 * source of the AI page; it replaces a dollar list kept here before, which compared euros with
 * dollars and aged with every new model.
 */
export function listPricesByModel(
  connections: ConnectionView[],
  prices: PriceView | null,
): Map<string, { input: number; output: number }> {
  const out = new Map<string, { input: number; output: number }>();
  if (!prices) return out;
  for (const c of connections)
    for (const m of Object.values(c.models)) {
      const confident = m ? prices.models[m.id]?.confident : null;
      if (m && confident && !out.has(m.model)) out.set(m.model, { input: confident.input, output: confident.output });
    }
  return out;
}

/**
 * The list price a model's entered price is far below (under half), or null: no list price known, no
 * price, or close enough. A model is matched by its name, or as a dated version of one (claude-haiku-4-5-20251001).
 * It catches a price entered wrongly: once the cache prices stood in for Opus 5.5's, the
 * factory took Opus for the cheapest writer and its costs showed a tenth of the real ones.
 */
export function belowListPrice(
  model: string,
  input: number | null,
  output: number | null,
  lists: Map<string, { input: number; output: number }>,
): { input: number; output: number } | null {
  const key = [...lists.keys()]
    .filter((k) => model === k || model.startsWith(`${k}-`))
    .sort((a, b) => b.length - a.length)[0];
  const list = key ? lists.get(key)! : null;
  if (!list) return null;
  return (input !== null && input < list.input / 2) || (output !== null && output < list.output / 2) ? list : null;
}

/** A task's effort as the portal takes it: the task's own, else its model's, else the platform default; null where the provider ignores it. */
export function effortFor(
  vendor: AiVendor,
  model: ModelView,
  own: Effort | undefined,
): { level: Effort; from: "task" | "model" | "default"; sent: Effort } | null {
  if (model.kind !== "chat" || !takesEffort(vendor)) return null;
  const level = own ?? model.effort ?? PLATFORM_EFFORT;
  return { level, from: own ? "task" : model.effort ? "model" : "default", sent: sentEffort(vendor, level) };
}

export interface TaskUse {
  connection: ConnectionView;
  model: ModelView;
  standIn: boolean;
  /** own: the task's own provider; inherited: another task's (`from`); factory: the course factory's pick. */
  via: "own" | "inherited" | "factory";
  from: Purpose | null;
  backups: number;
  effort: ReturnType<typeof effortFor>;
}

/** What serves a task now, by the saved set-up: provider, model and effort; null when nothing does. A factory check leaves out the provider whose work it checks. */
export function taskUse(
  connections: ConnectionView[],
  routes: Routes,
  efforts: TaskEfforts,
  purpose: Purpose,
): TaskUse | null {
  const { source, list } = serving(connections, routes, purpose);
  if (!source) return null;
  const pick = FACTORY_PURPOSES.includes(purpose)
    ? factoryPick(connections, routes, purpose)
    : list[0]
      ? { ...list[0], left: null }
      : null;
  if (!pick) return null;
  const at = list.findIndex((s) => s.connection.id === pick.connection.id);
  return {
    connection: pick.connection,
    model: pick.model,
    standIn: list[at]?.standIn ?? false,
    via: FACTORY_PURPOSES.includes(purpose) && pick.left ? "factory" : source === purpose ? "own" : "inherited",
    from: source === purpose ? null : source,
    backups: Math.max(0, list.length - 1 - at),
    effort: effortFor(pick.connection.vendor, pick.model, efforts[purpose]),
  };
}

/**
 * How "auto-assign" fills the tasks: by price only. "cheapest" puts the cheapest
 * model of the task's kind first; "best" the most expensive (within a kind the dearer model is
 * the stronger one, until there are quality measures); "balanced" the one in the middle of the price
 * order. Then the others as backups, in the same order. A person checks and saves it; the portal
 * then keeps exactly to it.
 */
export const ASSIGN_STRATEGIES = ["cheapest", "best", "balanced"] as const;
export type AssignStrategy = (typeof ASSIGN_STRATEGIES)[number];

/** A model's place for a strategy: lower first. Models without a price after the priced ones. */
function rankFor(strategy: AssignStrategy, priced: number[]) {
  const sorted = [...priced].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)]! : 0;
  return (w: number | null) =>
    w === null
      ? Number.POSITIVE_INFINITY
      : strategy === "cheapest"
        ? w
        : strategy === "best"
          ? -w
          : Math.abs(w - median) + w / 1e6;
}

/**
 * A whole set-up for the text tasks from the providers' models and prices. Pure. Only models of the
 * task's exact kind count (no stand-ins); a factory check never puts the provider whose work it
 * checks in the list. Speech and other tasks stay as they are.
 */
export function assignRoutes(
  connections: ConnectionView[],
  strategy: AssignStrategy,
  current: Routes = {},
): { routes: Routes; changed: Purpose[]; empty: Purpose[] } {
  const routes: Routes = { ...current };
  const changed: Purpose[] = [];
  const empty: Purpose[] = [];
  const text = PURPOSES.filter((p) => roleKind(PURPOSE_ROLE[p]) === "chat");
  // The ones others are checked against first, so a check knows whose work it checks.
  const order = [...text.filter((p) => !FACTORY_PURPOSES.includes(p)), ...FACTORY_PURPOSES];
  for (const purpose of order) {
    const role = PURPOSE_ROLE[purpose];
    // A provider that spent its month's budget serves nothing now.
    const spent = (c: ConnectionView) => c.monthlyBudget !== null && c.spentThisMonth >= c.monthlyBudget;
    const candidates = connections.flatMap((c) =>
      c.models[role] && !spent(c) ? [{ connection: c, model: c.models[role]! }] : [],
    );
    const against = CHECKS_AGAINST[purpose];
    // The author as the set-up has it: the task's own provider, else the one it inherits.
    const author = against ? serving(connections, routes, against).list[0]?.connection : undefined;
    const allowed = candidates.filter((x) => !author || providerKey(x.connection) !== providerKey(author));
    const rank = rankFor(
      strategy,
      allowed.flatMap((x) => (weight(x.model) === null ? [] : [weight(x.model)!])),
    );
    const ids = allowed
      .sort((a, b) => rank(weight(a.model)) - rank(weight(b.model)))
      .map((x) => x.connection.id)
      .slice(0, SINGLE_PROVIDER.includes(purpose) ? 1 : MAX_ROUTE_MODELS);
    if (!ids.length) {
      empty.push(purpose);
      continue;
    }
    if (JSON.stringify(ids) !== JSON.stringify(current[purpose] ?? [])) changed.push(purpose);
    routes[purpose] = ids;
  }
  return { routes, changed, empty };
}

/** The models' list prices, synced once a day from two public lists (portal ADR 0421). */
export const PRICE_SOURCES = ["openrouter", "litellm"] as const;
export type PriceSource = (typeof PRICE_SOURCES)[number];
export type PriceStatus =
  "matches" | "applied" | "pending" | "manual" | "below_list" | "single" | "differs" | "not_found";
export interface ListPrice {
  input: number;
  output: number;
  cacheRead: number | null;
  cacheWrite: number | null;
  id?: string;
}
export interface ModelPrice {
  status: PriceStatus;
  sources: Record<PriceSource, ListPrice | null>;
  confident: ListPrice | null;
  appliedAt: string | null;
  checkedAt: string;
}
export interface PriceView {
  settings: { autoApply: boolean; tolerance: number };
  run: {
    startedAt: string | null;
    finishedAt: string | null;
    error: string | null;
    usdPerEur: number | null;
    rateDate: string | null;
    counts: Record<string, number>;
  };
  models: Record<string, ModelPrice>;
}
/** Statuses a person should look at. */
export const PRICE_FLAGGED: readonly PriceStatus[] = ["pending", "below_list", "single", "differs"];
