import { keyHint } from "./ai-providers.js";
import { insertConnection, routes, saveRoutes, scopeSettings, setModel } from "./ai-setup.js";
import type { Sql } from "./db.js";
import { sealSecret } from "./org-audit.js";

/*
 * The portal's speech recognition server from its environment (ASR_PROVIDER=whisper-http, ASR_URL,
 * ASR_API_KEY, ASR_MODEL) as a provider of the platform's AI with a
 * model for speech recognition, which the portal then uses where an organisation has none of its own
 * (its SpeechResolver, ADR 0114). It reaches the same server the same way: OpenAI's address as
 * OpenAI, any other as an own server at that address; the key sealed with the console's key.
 */

/** What became of the portal's speech server. */
export type AsrImport = "imported" | "kept" | "unset";

/** The provider the portal's ASR_URL names: OpenAI by its address, else an own server there. */
export function asrServer(url: string): { vendor: "openai" | "compatible"; endpoint: string | null } {
  return /^https:\/\/api\.openai\.com(\/v1)?\/?$/i.test(url)
    ? { vendor: "openai", endpoint: null }
    : { vendor: "compatible", endpoint: url.replace(/\/+$/, "") };
}

/**
 * Adds the portal's speech server as a platform provider, unless the platform has speech recognition
 * already (a model of the role on any of its providers: the console's set-up wins). Returns whether
 * the platform's AI is switched off, in which case the portal hears nothing through it until it is on.
 */
export async function importAsr(
  sql: Sql,
  env: Readonly<Record<string, string>>,
  consoleKey: Buffer | null,
): Promise<{ result: AsrImport; platformAiOff: boolean }> {
  const url = env.ASR_URL?.trim();
  if (env.ASR_PROVIDER !== "whisper-http" || !url) return { result: "unset", platformAiOff: false };
  if (!/^https?:\/\/\S+$/.test(url)) throw new Error("ASR_URL: not an http(s) address");
  const apiKey = env.ASR_API_KEY?.trim() || null;
  if (apiKey && !consoleKey) throw new Error("the console has no CONSOLE_KMS_KEY to seal ASR_API_KEY with");
  const model = env.ASR_MODEL?.trim() || "whisper-1";
  return sql.begin(async (tx) => {
    const off = !(await scopeSettings(tx)).enabled;
    const [has] = await tx`select 1 from platform.ai_models where tenant_id is null and role = 'transcription'`;
    if (has) return { result: "kept" as const, platformAiOff: off };
    const { vendor, endpoint } = asrServer(url);
    const id = await insertConnection(tx, {
      name: "Speech recognition (from the portal's settings)",
      vendor,
      sealedKey: apiKey && consoleKey ? sealSecret(consoleKey, apiKey).toString("base64") : null,
      keyHint: apiKey ? keyHint(apiKey) : null,
      endpoint,
    });
    await setModel(tx, id, "transcription", model);
    if (!(await routes(tx))["transcription.media"]?.length)
      await saveRoutes(tx, { "transcription.media": [id] }, false);
    return { result: "imported" as const, platformAiOff: off };
  });
}
