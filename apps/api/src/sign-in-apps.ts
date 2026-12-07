import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { sealSecret } from "./org-audit.js";

/*
 * The platform's sign-in apps at Google, Microsoft and GitHub: the
 * client id and secret of each, sealed with the console's key (portal ADR 0442) in
 * platform.platform_oauth_apps, read by the portal every minute. Whether people may sign in with one
 * stays the switch under Settings (the platform setting `oauth`). The secrets never come back.
 */

export const OAUTH_PROVIDERS = ["google", "microsoft", "github"] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

/** A sign-in app: the secret only for a new app or to replace it; Microsoft's directory (default common). */
export const SaveSignInApp = z
  .object({
    clientId: z.string().trim().min(1).max(300).regex(/^\S+$/, "no spaces"),
    clientSecret: z.string().trim().min(8).max(500).optional(),
    tenant: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9.-]{1,100}$/, "common, organizations, consumers, a tenant id or a domain")
      .optional(),
  })
  .strict();
const Provider = z.enum(OAUTH_PROVIDERS);

/** Saves a provider's app; false when no secret was given for a new app. */
export async function saveSignInApp(
  sql: Sql,
  consoleKey: Buffer,
  provider: OAuthProvider,
  app: { clientId: string; clientSecret?: string; tenant?: string | null },
  only: "always" | "if-missing" = "always",
): Promise<boolean> {
  const [before] = await sql<
    { clientId: string; clientSecret: Buffer }[]
  >`select client_id, client_secret from platform_oauth_apps where provider = ${provider}`;
  if (before && only === "if-missing") return false;
  // The same app keeps its secret when the field stays empty.
  const secret = app.clientSecret
    ? sealSecret(consoleKey, app.clientSecret)
    : before?.clientId === app.clientId
      ? before.clientSecret
      : null;
  if (!secret) return false;
  const tenant = provider === "microsoft" ? (app.tenant ?? "common") : null;
  await sql`
    insert into platform_oauth_apps (provider, client_id, client_secret, tenant, updated_by)
    values (${provider}, ${app.clientId}, ${secret}, ${tenant}, null)
    on conflict (provider) do update set client_id = excluded.client_id, client_secret = excluded.client_secret,
      tenant = excluded.tenant, updated_by = null, updated_at = now()`;
  return true;
}

export function signInAppRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const view = async () => {
    const rows = await sql<
      { provider: OAuthProvider; clientId: string; tenant: string | null; updatedAt: Date }[]
    >`select provider, client_id, tenant, updated_at from platform_oauth_apps`;
    const redirect = (p: OAuthProvider) =>
      config.portalApiUrl ? `${config.portalApiUrl}/v1/auth/oauth/${p}/callback` : null;
    return Object.fromEntries(
      OAUTH_PROVIDERS.map((p) => {
        const r = rows.find((x) => x.provider === p);
        return [
          p,
          {
            configured: !!r,
            clientId: r?.clientId ?? null,
            tenant: r?.tenant ?? null,
            updatedAt: r?.updatedAt.toISOString() ?? null,
            redirectUrl: redirect(p),
          },
        ];
      }),
    );
  };

  app.get("/api/settings/sign-in-apps", { preHandler: guard("settings", "read") }, async () => ({
    apps: await view(),
  }));

  app.put("/api/settings/sign-in-apps/:provider", { preHandler: guard("settings", "write") }, async (req) => {
    const provider = Provider.parse((req.params as { provider: string }).provider);
    const body = SaveSignInApp.parse(req.body);
    if (!config.consoleKey)
      throw new AuthError(409, "no_console_key", "the console can't seal the secret (CONSOLE_KMS_KEY)");
    if (!(await saveSignInApp(sql, config.consoleKey, provider, body)))
      throw new AuthError(400, "oauth_secret_required", "clientSecret: needed for a new app");
    await auth.audit(
      req.staff?.id ?? null,
      "sign_in_app_saved",
      { provider, clientId: body.clientId, secretReplaced: !!body.clientSecret },
      req.ip,
    );
    return { apps: await view() };
  });

  app.delete("/api/settings/sign-in-apps/:provider", { preHandler: guard("settings", "write") }, async (req) => {
    const provider = Provider.parse((req.params as { provider: string }).provider);
    await sql`delete from platform_oauth_apps where provider = ${provider}`;
    await auth.audit(req.staff?.id ?? null, "sign_in_app_removed", { provider }, req.ip);
    return { apps: await view() };
  });
}
