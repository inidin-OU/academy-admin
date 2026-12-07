import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { sealSecret } from "./org-audit.js";

/** As the portal's SavePlatformSlackRequest: the secrets only for a new app (or to replace them). */
const SaveSlack = z
  .object({
    clientId: z
      .string()
      .trim()
      .regex(/^[0-9]+\.[0-9]+$/, "a Slack client ID looks like 1234567890.1234567890"),
    clientSecret: z.string().trim().min(16).max(200).optional(),
    signingSecret: z.string().trim().min(16).max(200).optional(),
  })
  .strict();

/**
 * The platform's Slack app (the portal's ADR 0065): its client id and its two secrets, sealed with
 * the console's own key (portal ADR 0442); the portal reads them for every organisation's installation and every event.
 * The secrets never come back; the addresses to enter at Slack are the portal API's.
 */
export function slackRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const api = config.portalApiUrl;

  const view = async () => {
    const [p] = await sql<{ clientId: string; updatedAt: Date }[]>`select client_id, updated_at from platform_slack`;
    return {
      configured: !!p,
      clientId: p?.clientId ?? null,
      updatedAt: p?.updatedAt.toISOString() ?? null,
      eventsUrl: api ? `${api}/v1/slack/events` : null,
      redirectUrl: api ? `${api}/v1/slack/oauth/callback` : null,
    };
  };

  app.get("/api/slack", { preHandler: guard("slack", "read") }, async () => ({ slack: await view() }));

  app.put("/api/slack", { preHandler: guard("slack", "write") }, async (req) => {
    const body = SaveSlack.parse(req.body);
    const key = config.consoleKey!;
    if ((body.clientSecret || body.signingSecret) && !config.consoleKey)
      throw new AuthError(409, "no_console_key", "the console can't seal the secrets (CONSOLE_KMS_KEY)");
    const [before] = await sql<
      { clientId: string; clientSecret: Buffer; signingSecret: Buffer }[]
    >`select client_id, client_secret, signing_secret from platform_slack`;
    const same = before?.clientId === body.clientId;
    // The same app keeps its secrets when the fields stay empty; they are taken over sealed as they are.
    const clientSecret = body.clientSecret ? sealSecret(key, body.clientSecret) : same ? before!.clientSecret : null;
    const signingSecret = body.signingSecret
      ? sealSecret(key, body.signingSecret)
      : same
        ? before!.signingSecret
        : null;
    if (!clientSecret || !signingSecret)
      throw new AuthError(400, "slack_secrets_required", "clientSecret and signingSecret: needed for a new app");
    await sql`insert into platform_slack (id, client_id, client_secret, signing_secret, updated_by)
      values (true, ${body.clientId}, ${clientSecret}, ${signingSecret}, null)
      on conflict (id) do update set client_id = excluded.client_id, client_secret = excluded.client_secret, signing_secret = excluded.signing_secret,
        updated_by = null, updated_at = now()`;
    await auth.audit(
      req.staff!.id,
      "slack_app_saved",
      { clientId: body.clientId, secretsReplaced: { client: !!body.clientSecret, signing: !!body.signingSecret } },
      req.ip,
    );
    return { slack: await view() };
  });

  app.delete("/api/slack", { preHandler: guard("slack", "write") }, async (req) => {
    await sql`delete from platform_slack`;
    await auth.audit(req.staff!.id, "slack_app_removed", {}, req.ip);
    return { ok: true };
  });
}
