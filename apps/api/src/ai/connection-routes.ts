/**
 * A stored provider's upkeep and the order of providers per task: removing a provider, asking its models again,
 * and saving every task's providers with the platform's switch. Adding and changing a provider are in ai.ts.
 */
import type { FastifyInstance } from "fastify";
import { AuthError } from "../auth.js";
import { AI_PURPOSE_ROLE, aiPurposeKind, type AiEffort, type AiPurpose } from "../ai-catalog.js";
import {
  checkRoutes,
  connections,
  models,
  pruneRoutes,
  saveRoutes,
  saveScopeSettings,
  saveTaskEfforts,
  type Routes,
} from "../ai-setup.js";
import { bad, scrub, type AiContext } from "./context.js";
import { IdParams, SaveRouting } from "./schemas.js";

/** Removing and re-checking a provider, then the routing, after changing a provider. */
export function connectionRoutes(app: FastifyInstance, ctx: AiContext) {
  const { sql, auth, write, opened, view, load, checkAll } = ctx;

  app.delete<{ Params: { id: string } }>("/api/ai/connections/:id", write, async (req) => {
    const { id } = IdParams.parse(req.params);
    await sql.begin(async (tx) => {
      await load(tx, id);
      await tx`delete from platform.ai_connections where id = ${id} and tenant_id is null`;
      await pruneRoutes(tx);
    });
    await auth.audit(req.staff!.id, "ai.connection_removed", { target: `ai_connection:${id}` }, req.ip);
    return view();
  });

  /** Asks every model of the provider again (after an outage, or to see whether the key still works). */
  app.post<{ Params: { id: string } }>("/api/ai/connections/:id/check", write, async (req) => {
    const { id } = IdParams.parse(req.params);
    const c = await load(sql, id);
    const own = (await models(sql)).filter((m) => m.connectionId === id);
    if (!own.length) throw new AuthError(409, "ai_no_model", "choose a model for this provider first");
    const key = opened(c);
    let error: string | null = null;
    try {
      await checkAll(
        c,
        key,
        Object.fromEntries(own.map((m) => [m.role, m.model])),
        own.find((m) => m.role === "speech")?.voice ?? null,
      );
    } catch (err) {
      error = scrub(err instanceof Error ? err.message : String(err), key).slice(0, 300);
    }
    await sql`update platform.ai_connections set checked_at = now(), check_error = ${error} where id = ${id} and tenant_id is null`;
    return view();
  });

  /**
   * The providers of every task, in order. Text tasks without providers of their own take the
   * default's, so the default needs one as soon as any text task has some. The platform's switch comes along.
   */
  app.put("/api/ai/routing", write, async (req) => {
    const body = SaveRouting.parse(req.body);
    const next = Object.fromEntries(Object.entries(body.routes).filter(([, ids]) => ids && ids.length)) as Routes;
    const chat = Object.keys(next).some((k) => aiPurposeKind(k as AiPurpose) === "chat");
    if (chat && !next["chat.default"]?.length) throw bad("routes.chat.default: the default needs a provider");
    if (body.enabled && !next["chat.default"]?.length)
      throw new AuthError(409, "platform_ai_not_configured", "add a provider with a language model first");
    const efforts =
      body.efforts &&
      (Object.fromEntries(Object.entries(body.efforts).filter(([, e]) => e)) as Partial<Record<AiPurpose, AiEffort>>);
    const notText = Object.keys(efforts ?? {}).find((p) => aiPurposeKind(p as AiPurpose) !== "chat");
    if (notText) throw bad(`efforts.${notText}: only text tasks take an effort`);
    await sql.begin(async (tx) => {
      const problem = checkRoutes(await connections(tx), await models(tx), next);
      if (problem) throw bad(problem);
      await saveRoutes(tx, next, true);
      if (efforts) await saveTaskEfforts(tx, efforts);
      if (body.enabled !== undefined) await saveScopeSettings(tx, { enabled: body.enabled });
    });
    await auth.audit(
      req.staff!.id,
      "ai.routing_changed",
      {
        target: "ai_routing",
        tasks: Object.fromEntries(Object.entries(next).map(([k, v]) => [k, v!.length])),
        needs: Object.fromEntries(Object.keys(next).map((k) => [k, AI_PURPOSE_ROLE[k as AiPurpose]])),
        enabled: body.enabled,
        ...(efforts ? { efforts } : {}),
      },
      req.ip,
    );
    return view();
  });
}
