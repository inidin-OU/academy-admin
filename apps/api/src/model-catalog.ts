import type { FastifyInstance } from "fastify";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import type { CatalogEntry, CatalogPrice, CatalogVendor } from "./litellm.js";
import { operationDay } from "./time/operation.js";

/*
 * The models the vendors offer (migration 0028): read from LiteLLM's price file, which the daily
 * price sync downloads anyway (litellm.ts), and kept in admin.ai_model_catalog. The website
 * assistant's page offers them per provider and task and fills in their list prices; a model not
 * listed can still be typed in. The console can't ask the providers itself: the site's keys are
 * sealed to the site.
 */

/** Puts the newest list in place of the last one, in one transaction; how many it holds. No list or an empty one (a file of another form) keeps the last. */
export async function storeCatalog(admin: Sql, entries: CatalogEntry[] | null): Promise<number> {
  if (!entries?.length) return 0;
  await admin.begin(async (tx) => {
    await tx`delete from admin.ai_model_catalog`;
    for (const e of entries)
      await tx`
        insert into admin.ai_model_catalog (vendor, mode, model, price, endpoints, reasoning, deprecation, successor)
        values (${e.vendor}, ${e.mode}, ${e.model}, ${tx.json(e.price as never)}, ${e.endpoints}::text[], ${e.reasoning}, ${e.deprecation}::date, ${e.successor})`;
  });
  return entries.length;
}

/** The catalog as stored, and when it was read last (null: never). */
export async function readCatalog(admin: Sql): Promise<{ entries: CatalogEntry[]; checkedAt: string | null }> {
  const rows = await admin<(CatalogEntry & { checkedAt: Date })[]>`
    select vendor, mode, model, price, endpoints, reasoning, deprecation::text as deprecation, successor, checked_at
    from admin.ai_model_catalog`;
  let last: Date | null = null;
  for (const r of rows) if (!last || r.checkedAt > last) last = r.checkedAt;
  return {
    entries: rows.map(({ checkedAt: _, ...e }) => ({ ...e, price: e.price ?? {}, endpoints: e.endpoints ?? [] })),
    checkedAt: last?.toISOString() ?? null,
  };
}

// ── What the website assistant offers per task ──

export const ASSISTANT_TASKS = ["chat", "transcription", "speech", "realtime"] as const;
export type AssistantTask = (typeof ASSISTANT_TASKS)[number];

/** A model as the page offers it: the price in the site's units for the task. */
export interface Offer {
  model: string;
  price: { in?: number; out?: number; cacheRead?: number; minute?: number; millionChars?: number };
  reasoning?: true;
  deprecation?: string;
  successor?: string;
}
export type Offers = Record<AssistantTask, Partial<Record<CatalogVendor, Offer[]>>>;

/** OpenAI's chat models the site can't use as chat: search, research, codex, audio, image … (like ai-providers' list). */
const OPENAI_NOT_CHAT =
  /embedding|whisper|transcribe|tts|audio|realtime|gpt-live|image|dall-e|moderation|search|babbage|davinci|instruct|codex|deep-research|computer-use|cyber|research|discovery|container|-pro\b/;
const MISTRAL_NOT_CHAT = /voxtral|embed|ocr|moderation|fim/;
/** A dated copy of a model (gpt-realtime-2025-08-28, claude-opus-4-5-20251101): left out when the undated one is listed. */
const undated = (model: string) => model.replace(/-(\d{8}|\d{4}-\d{2}-\d{2})$/, "");
/** Only the prices given. */
const given = (p: Offer["price"]): Offer["price"] =>
  Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) as Offer["price"];

type Fit = [AssistantTask, Offer["price"]][];

function chatFit(e: CatalogEntry, m: string, p: CatalogPrice): Fit {
  if (e.vendor === "openai" && (OPENAI_NOT_CHAT.test(m) || !/^(gpt-|chatgpt-|o\d)/.test(m))) return [];
  if (e.vendor === "mistral" && MISTRAL_NOT_CHAT.test(m)) return [];
  if (p.in === undefined || p.out === undefined) return [];
  return [["chat", given({ in: p.in, out: p.out, cacheRead: p.cacheRead })]];
}

/** Written down after (/v1/audio/transcriptions) or live: OpenAI's realtime transcription, Mistral's realtime Voxtral. */
function transcriptionFit(e: CatalogEntry, m: string, p: CatalogPrice): Fit {
  if (e.vendor === "anthropic" || /diariz/.test(m)) return [];
  const has = (path: string) => e.endpoints.includes(path);
  const named = /live|realtime/.test(m);
  const openai = e.vendor === "openai";
  const live = openai ? named || has("/v1/realtime/transcription_sessions") || has("/v1/realtime") : /realtime/.test(m);
  const after = openai ? !named && (!e.endpoints.length || has("/v1/audio/transcriptions")) : !live;
  const price = given({ minute: p.minute });
  const fit: Fit = [];
  if (after) fit.push(["transcription", price]);
  if (live) fit.push(["realtime", price]);
  return fit;
}

/** Which of the site's tasks an entry fits (the site's lib/assistant/config.ts), with its price there. */
function fits(e: CatalogEntry): Fit {
  const m = e.model.toLowerCase();
  const p = e.price;
  if (e.mode === "chat") return chatFit(e, m, p);
  if (e.mode === "audio_transcription") return transcriptionFit(e, m, p);
  if (e.mode === "audio_speech")
    return e.vendor === "anthropic" ? [] : [["speech", given({ millionChars: p.millionChars })]];
  // The site reads aloud over OpenAI's Realtime API with gpt-realtime-… (its speaksRealtime): text in, audio out.
  if (e.vendor !== "openai" || !m.startsWith("gpt-realtime") || /translate|whisper|transcribe/.test(m)) return [];
  return [["speech", given({ in: p.in, out: p.audioOut })]];
}

const offerOf = (e: CatalogEntry, task: AssistantTask, price: Offer["price"]): Offer => ({
  model: e.model,
  price,
  ...(e.reasoning && task === "chat" ? { reasoning: true as const } : {}),
  ...(e.deprecation ? { deprecation: e.deprecation } : {}),
  ...(e.successor ? { successor: e.successor } : {}),
});

/**
 * The catalog per task and provider: chat models; speech recognition written down after or live;
 * speech output per character through /audio/speech or OpenAI's gpt-realtime-… voices in tokens.
 * Models already ended and dated copies of listed ones are left out; newest names first.
 */
// A model ends on its vendor's calendar day; the platform counts it from its own today (stage 1).
export function offersFor(entries: CatalogEntry[], today = operationDay()): Offers {
  const out: Offers = { chat: {}, transcription: {}, speech: {}, realtime: {} };
  const names = new Set(entries.map((e) => `${e.vendor}|${e.mode}|${e.model}`));
  for (const e of entries) {
    if (e.deprecation && e.deprecation <= today) continue;
    const plain = undated(e.model);
    if (plain !== e.model && names.has(`${e.vendor}|${e.mode}|${plain}`)) continue;
    for (const [task, price] of fits(e)) (out[task][e.vendor] ??= []).push(offerOf(e, task, price));
  }
  for (const task of ASSISTANT_TASKS)
    for (const list of Object.values(out[task]))
      list.sort((a, b) => b.model.localeCompare(a.model, "en", { numeric: true }));
  return out;
}

/** The models to choose from per task and provider. Empty until the price sync ran once; an own server has no list. */
export function modelCatalogRoutes(app: FastifyInstance, db: Db) {
  app.get("/api/site-assistant/models", { preHandler: guard("siteAssistant", "read") }, async () => {
    const { entries, checkedAt } = await readCatalog(db.admin);
    return { checkedAt, offers: offersFor(entries) };
  });
}
