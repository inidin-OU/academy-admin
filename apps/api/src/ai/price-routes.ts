/**
 * The models' list prices in the AI area (the portal's ADR 0421): what both lists say, the sync now, its
 * settings, and a person taking a list price. Its own part because the price sync is a topic of its own.
 */
import type { FastifyInstance } from "fastify";
import { AuthError } from "../auth.js";
import { applyListPrice, priceView, syncPrices } from "../price-sync.js";
import type { AiContext } from "./context.js";
import { ApplyListPrice, IdParams, SavePriceSync } from "./schemas.js";

/** The list price routes, after GET /api/ai. */
export function priceRoutes(app: FastifyInstance, ctx: AiContext) {
  const { db, config, auth, read, write, caller, view } = ctx;
  const priceAudit =
    (req: { ip: string }) => (staffId: string | null, action: string, detail: Record<string, unknown>) =>
      auth.audit(staffId, action, detail, req.ip);

  app.get("/api/ai/prices", read, async () => ({ prices: await priceView(db.admin) }));

  /** Reads both lists now and applies what the rules allow; the daily run does the same. */
  app.post("/api/ai/prices/sync", write, async (req) => {
    let result;
    try {
      result = await syncPrices(db, caller, config.prices, priceAudit(req), { by: req.staff!.id, force: true });
    } catch (err) {
      throw new AuthError(502, "price_sync_failed", (err instanceof Error ? err.message : String(err)).slice(0, 200));
    }
    // Another run is under way (the daily one, or another person's): this one doesn't start beside it.
    if (!result.ran) {
      throw new AuthError(
        409,
        "price_sync_running",
        `a price sync is running since ${result.running?.since ?? "a moment ago"}: its result shows here when it is done; try again after it`,
      );
    }
    await auth.audit(req.staff!.id, "ai.prices_synced", { counts: result.counts, errors: result.errors }, req.ip);
    return { prices: await priceView(db.admin) };
  });

  app.put("/api/ai/prices/settings", write, async (req) => {
    const body = SavePriceSync.parse(req.body ?? {});
    await db.admin`
      update admin.ai_price_sync set auto_apply = coalesce(${body.autoApply ?? null}::boolean, auto_apply), tolerance = coalesce(${body.tolerance ?? null}::numeric, tolerance),
        updated_by = ${req.staff!.id}, updated_at = now()
      where id`;
    await auth.audit(req.staff!.id, "ai.price_sync_settings", { target: "ai_price_sync", ...body }, req.ip);
    return { prices: await priceView(db.admin) };
  });

  /** A person takes a list price for a platform model: the agreed one, or one list's. */
  app.post<{ Params: { id: string } }>("/api/ai/prices/:id/apply", write, async (req) => {
    const { id } = IdParams.parse(req.params);
    const { source } = ApplyListPrice.parse(req.body ?? {});
    if (!(await applyListPrice(db, id, source, req.staff!.id, priceAudit(req))))
      throw new AuthError(404, "not_found", "no list price for this model");
    return { prices: await priceView(db.admin), ...(await view()) };
  });
}
