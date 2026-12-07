import type { FastifyInstance, FastifyReply } from "fastify";
import { AuthError } from "./auth.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";

/**
 * The operator's product name and logo (platform_operator, kept on the Operator page) for the
 * console's own header. Every signed-in team member reads them; the Operator page itself needs the
 * operations role. Nothing is shown before sign-in: the sign-in page has a plain text mark. A portal
 * without the table (before its migration 0327) has neither, and the header shows the text mark.
 */

/** The stored logo as a picture only: no script in an SVG runs, whatever it holds. */
export async function sendLogo(sql: Sql, reply: FastifyReply, cache = "private, no-store") {
  const [r] = await sql<
    { logo: Buffer | null; logoType: string | null }[]
  >`select logo, logo_type from platform_operator where id`;
  if (!r?.logo || !r.logoType) throw new AuthError(404, "no_logo", "no logo is set");
  return reply
    .header("content-type", r.logoType)
    .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
    .header("x-content-type-options", "nosniff")
    .header("cache-control", cache)
    .send(r.logo);
}

export function brandRoutes(app: FastifyInstance, db: Db) {
  const sql = db.core;
  const anyone = { preHandler: guard("overview", "read") };
  const kept = async () =>
    (await sql<{ ok: boolean }[]>`select to_regclass('platform_operator') is not null as ok`)[0]?.ok === true;

  app.get("/api/brand", anyone, async () => {
    if (!(await kept())) return { productName: null, logo: null };
    const [r] = await sql<
      {
        productName: string | null;
        logoAlt: string | null;
        logoWidth: number | null;
        logoHeight: number | null;
        hasLogo: boolean;
        updatedAt: Date | null;
      }[]
    >`select product_name, logo_alt, logo_width, logo_height, logo is not null and logo_type is not null as has_logo, updated_at
      from platform_operator where id`;
    return {
      productName: r?.productName ?? null,
      logo: r?.hasLogo
        ? {
            width: r.logoWidth,
            height: r.logoHeight,
            alt: r.logoAlt,
            updatedAt: r.updatedAt?.toISOString() ?? null,
          }
        : null,
    };
  });

  // The address carries the logo's updatedAt, so a new logo is a new address: an hour in the browser is safe.
  app.get("/api/brand/logo", anyone, async (_req, reply) => {
    if (!(await kept())) throw new AuthError(404, "no_logo", "no logo is set");
    return sendLogo(sql, reply, "private, max-age=3600");
  });
}
