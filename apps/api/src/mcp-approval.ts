/** A console session grants one exact MCP action to its owner's write token for five minutes. */
import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Sql } from "./db.js";
import { guard } from "./guard.js";
import { allows, type RouteAccess } from "./permissions.js";
import { routeOf, TOOL_BY_NAME } from "./mcp-tools.js";
import { needsApproval } from "./mcp-tool-kit.js";

const Approval = z
  .object({ tokenId: z.uuid(), tool: z.string().max(120), arguments: z.record(z.string(), z.unknown()) })
  .strict();
type Grant = z.infer<typeof Approval>;

/** JSONB-style ordering for object keys, preserving array order and exact scalar values. */
function digest(value: Grant): Buffer {
  const serialized = JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );
  return createHash("sha256").update(serialized).digest();
}

/** The atomic update consumes the grant once, including under simultaneous tool invocations. */
export async function consumeGrant(sql: Sql, staffId: string, value: Grant): Promise<boolean> {
  const rows = await sql`
    update admin.mcp_tokens set approval_hash = null, approval_until = null
    where id = ${value.tokenId} and staff_id = ${staffId} and scope = 'write' and revoked_at is null
      and expires_at > now() and approval_until > now() and approval_hash = ${digest(value)} returning id`;
  return rows.count === 1;
}

/** Only an authenticated browser session with a fresh second factor grants a reviewed operation. */
export function mcpApprovalRoute(app: FastifyInstance, sql: Sql, auth: Auth, routes: ReadonlyMap<string, RouteAccess>) {
  app.post("/api/mcp/approve", { preHandler: guard("overview", "read"), bodyLimit: 7_600_000 }, async (req) => {
    await auth.requireFresh(req.sessionToken);
    const grant = Approval.parse(req.body);
    const tool = TOOL_BY_NAME.get(grant.tool);
    const access = tool && routes.get(routeOf(tool));
    const me = req.staff;
    if (!me || !tool || !needsApproval(tool) || !access || !allows(me.roles, access))
      throw new AuthError(403, "forbidden", "this tool is unavailable for approval");
    tool.input.parse(grant.arguments);
    const result = await sql`
      update admin.mcp_tokens set approval_hash = ${digest(grant)}, approval_until = now() + interval '5 minutes'
      where id = ${grant.tokenId} and staff_id = ${me.id} and scope = 'write' and revoked_at is null and expires_at > now() returning id`;
    if (!result.count) throw new AuthError(404, "not_found", "no active write token of yours");
    await auth.audit(me.id, "mcp_action_approved", { tool: grant.tool, tokenId: grant.tokenId }, req.ip);
    return { ok: true };
  });
}
