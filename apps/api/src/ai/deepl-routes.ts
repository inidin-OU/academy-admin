/**
 * The platform's DeepL key, for its own learners (the portal's /v1/operator/deepl): shown by its hint, saved
 * after DeepL accepted it, removed.
 */
import type { FastifyInstance } from "fastify";
import { AuthError } from "../auth.js";
import { checkDeepl, keyHint } from "../ai-providers.js";
import { openSecret, sealSecret } from "../org-audit.js";
import type { AiContext } from "./context.js";
import { SaveDeepl } from "./schemas.js";

/** The DeepL key's routes, the AI area's last. */
export function deeplRoutes(app: FastifyInstance, ctx: AiContext) {
  const { config, sql, auth, read, write, caller, master } = ctx;

  /** The key as the portal stores it: raw sealed bytes. Its hint is made from the opened key, as the portal shows it. */
  async function deeplView() {
    const [r] = await sql<{ apiKey: Buffer; updatedAt: Date }[]>`select api_key, updated_at from platform_deepl`;
    let hint: string | null = null;
    if (r && config.consoleKey) {
      try {
        hint = keyHint(openSecret(config.consoleKey, r.apiKey));
      } catch {
        // Sealed under another key: configured, without a hint.
      }
    }
    return { configured: !!r, keyHint: hint, updatedAt: r?.updatedAt.toISOString() ?? null };
  }

  app.get("/api/deepl", read, deeplView);

  app.put("/api/deepl", write, async (req) => {
    const { apiKey: key } = SaveDeepl.parse(req.body);
    const sealed = sealSecret(master(), key);
    try {
      await checkDeepl(caller, config.ai.deeplUrl, key);
    } catch {
      throw new AuthError(400, "integration_key_invalid", "DeepL did not accept this key");
    }
    await sql`insert into platform_deepl (id, api_key, updated_by) values (true, ${sealed}, null)
      on conflict (id) do update set api_key = excluded.api_key, updated_by = null, updated_at = now()`;
    await auth.audit(req.staff!.id, "platform_deepl_saved", { target: "platform_deepl" }, req.ip);
    return deeplView();
  });

  app.delete("/api/deepl", write, async (req) => {
    await sql`delete from platform_deepl`;
    await auth.audit(req.staff!.id, "platform_deepl_removed", { target: "platform_deepl" }, req.ip);
    return deeplView();
  });
}
