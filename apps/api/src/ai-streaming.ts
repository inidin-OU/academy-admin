import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";

/** The portal's setting (`platform_settings.aiStreaming`, its ADR 0544): how long a streamed answer may stay silent. */
export const STREAMING_KEY = "aiStreaming";
export const STREAMING_MIN_S = 10;
export const STREAMING_MAX_S = 900;

export interface StreamingLimits {
  /** Until the model's first sign of output. */
  firstOutputS: number;
  /** The longest pause between two of its events after that. */
  pauseS: number;
}
export interface Streaming {
  /** The vendors' own services: Anthropic, OpenAI, Gemini, Mistral. */
  cloud: StreamingLimits;
  /** An organisation's or the platform's own OpenAI-compatible server. */
  ownServer: StreamingLimits;
}

/** The portal's defaults (its ADR 0544, owner 02.12.2026); the portal uses them for anything missing or out of range. */
export const STREAMING_DEFAULTS: Streaming = {
  cloud: { firstOutputS: 120, pauseS: 180 },
  ownServer: { firstOutputS: 180, pauseS: 60 },
};

const seconds = z.number().int().min(STREAMING_MIN_S).max(STREAMING_MAX_S);
const Limits = z.object({ firstOutputS: seconds, pauseS: seconds }).partial();
export const SaveStreaming = z.object({ cloud: Limits.optional(), ownServer: Limits.optional() }).strict();

/** The setting as stored, read as the portal reads it (its `streamingSetting`): whole seconds 10–900, else the default. */
export function streamingOf(value: unknown): Streaming {
  const v = (value ?? {}) as Partial<Record<keyof Streaming, Partial<Record<keyof StreamingLimits, unknown>>>>;
  const s = (n: unknown, fallback: number) => (seconds.safeParse(n).success ? (n as number) : fallback);
  const kind = (k: keyof Streaming): StreamingLimits => ({
    firstOutputS: s(v[k]?.firstOutputS, STREAMING_DEFAULTS[k].firstOutputS),
    pauseS: s(v[k]?.pauseS, STREAMING_DEFAULTS[k].pauseS),
  });
  return { cloud: kind("cloud"), ownServer: kind("ownServer") };
}

/**
 * The limits for streamed AI answers in the AI area (the portal's ADR 0544): per kind of server,
 * how long until the model's first sign of output and how long a pause after it. A model silent
 * longer is given up: before any text the task's next model answers, after it the answer ends and
 * the person sends the question again. The portal reads the setting once a minute.
 */
export function aiStreamingRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const load = async () => {
    const [row] = await sql<{ value: unknown }[]>`select value from platform_settings where key = ${STREAMING_KEY}`;
    return streamingOf(row?.value);
  };
  const view = async () => ({ streaming: await load(), defaults: STREAMING_DEFAULTS });

  app.get("/api/ai/streaming", { preHandler: guard("ai", "read") }, view);
  app.put("/api/ai/streaming", { preHandler: guard("ai", "write") }, async (req) => {
    const body = SaveStreaming.parse(req.body ?? {});
    const before = await load();
    const after: Streaming = {
      cloud: { ...before.cloud, ...body.cloud },
      ownServer: { ...before.ownServer, ...body.ownServer },
    };
    await sql`
      insert into platform_settings (key, value, updated_by) values (${STREAMING_KEY}, ${sql.json(after as never)}, null)
      on conflict (key) do update set value = excluded.value, updated_by = null, updated_at = now()`;
    await auth.audit(
      req.staff!.id,
      "ai.streaming_limits",
      { target: `platform_settings:${STREAMING_KEY}`, before, after },
      req.ip,
    );
    return view();
  });
}
