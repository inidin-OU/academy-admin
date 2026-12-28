/** The console's Fastify app: the request gate, the error handler, the sign-in and the areas' routes. */
import { hostUpdateRoutes } from "./host-update-routes.js";
import { logFetchRoutes } from "./log-fetch.js";
import { pqOverviewRoutes } from "./pq-overview.js";
import Fastify, { LogController, type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import { Auth, AuthError, type Next, type Staff } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { Limiter } from "./limiter.js";
import { trustProxyOf } from "./trust-proxy.js";
import { areasOf } from "./access.js";
import { held, type RouteAccess } from "./permissions.js";
import { handbookRoutes } from "./handbook.js";
import { accessOf, guard } from "./guard.js";
import { CALL_HEADER, McpCalls, mcpRoutes } from "./mcp.js";
import { mcpTokenRoutes } from "./mcp-tokens.js";
import { accountRoutes, staffZone } from "./account.js";
import { PasskeyAnswer } from "./passkeys.js";
import { overviewRoutes } from "./overview.js";
import { logRoutes } from "./logs.js";
import { aiOutageRoutes } from "./ai-outages.js";
import { opsEventRoutes } from "./ops-events.js";
import { opsEventAlarmRoutes } from "./ops-event-alarm-routes.js";
import { mailLogRoutes } from "./mail-log-routes.js";
import { onMailLogTrouble } from "./mail-log.js";
import { ConsoleEvents } from "./ops-events-recorder.js";
import { genReqId, loggerOptions, quietNotFound, REQUEST_ID_HEADER } from "./log-redaction.js";
import { teamRoutes } from "./team.js";
import { watchRoutes } from "./watch.js";
import { restoreCheckRoutes } from "./restore-checks.js";
import { mailRoutes } from "./mail.js";
import { settingsRoutes } from "./settings-routes.js";
import { maintenanceRoutes } from "./maintenance.js";
import { operatorRoutes } from "./operator.js";
import { brandRoutes } from "./brand.js";
import { organisationSignupRoutes } from "./organisation-signups.js";
import { mascotRoutes } from "./mascot.js";
import { organisationMascotRoutes } from "./org-mascots.js";
import { providerRoutes } from "./providers.js";
import { companionModelRoutes } from "./companion-models.js";
import { settingsRequestRoutes } from "./settings-requests.js";
import { reviewModelRoutes } from "./review-models.js";
import { betaCodeRoutes } from "./beta-codes.js";
import { legalRoutes } from "./legal.js";
import { slackRoutes } from "./slack.js";
import { proxyRoutes } from "./proxies.js";
import { contentCredentialsRoutes } from "./content-credentials.js";
import { liveProviderRoutes } from "./live-providers.js";
import { siteAssistantRoutes } from "./site-assistant.js";
import { siteAssistantKnowledgeRoutes } from "./site-assistant-knowledge.js";
import { labRoutes } from "./lab.js";
import { liveRelayRoutes } from "./live-relay.js";
import { liveRtcRoutes } from "./live-rtc.js";
import { materialRoutes } from "./material.js";
import { peopleRoutes } from "./people.js";
import { privacyRoutes } from "./privacy.js";
import { moderationRoutes } from "./moderation.js";
import { retentionRoutes } from "./retention.js";
import { contractRoutes } from "./contracts.js";
import { erasureRoutes } from "./erasures.js";
import { messageRoutes } from "./messages.js";
import { communityRoutes } from "./community.js";
import { creativeRoutes } from "./creative.js";
import { labReferenceRoutes } from "./lab-references.js";
import { ticketRoutes } from "./tickets.js";
import { commonsRoutes } from "./commons.js";
import { kitRoutes } from "./kits.js";
import { aiRoutes } from "./ai.js";
import { aiFallbackRoutes } from "./ai-fallbacks.js";
import { aiStreamingRoutes } from "./ai-streaming.js";
import { financeRoutes } from "./finance.js";
import { billingRoutes } from "./billing.js";
import { addonRoutes } from "./addons.js";
import { coursePointRoutes } from "./course-points.js";
import { addonInvoiceRoutes } from "./addon-invoices.js";
import { dsaRoutes } from "./dsa.js";
import { marketplaceRoutes } from "./marketplace.js";
import { jobRoutes } from "./platform-jobs.js";
import { watches } from "./access.js";
import { readPersonZones } from "./time/person.js";
import { missingTableIgnored } from "./ignored.js";

declare module "fastify" {
  interface FastifyRequest {
    staff: Staff | null;
    /** The session cookie of a signed-in page (never set for an MCP tool call): confirming again and adding passkeys need it. */
    sessionToken: string | null;
  }
}

/** The session cookie: httpOnly, this host only, never sent from another site. */
const cookieName = (config: Config) => (config.secureCookies ? "__Host-admin_session" : "admin_session");

function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

const Login = z.object({ email: z.string().max(254), password: z.string().max(500) });
const Ticket = z.object({ ticket: z.string().min(20).max(100) });
const Code = Ticket.extend({ code: z.string().max(12) });
const NewPassword = Ticket.extend({ password: z.string().max(500) });
const PasskeyPrompt = z.object({ ticket: z.string().min(20).max(100).optional() });
const PasskeyStep = PasskeyAnswer.extend({ ticket: z.string().min(20).max(100).optional() });

/**
 * The console's API, under /api on the console's own host (ADR 0261). Changing requests must
 * come from the console's own pages (Origin), and its cookie is SameSite=Strict: no other site can
 * act in a team member's name. The one exception is /api/mcp: it reads no cookie, only a console
 * MCP token, and runs its tools as in-process calls of these same routes (mcp.ts).
 */
/**
 * The signed-in team member, the areas their roles open and each function they may read ("fn") and
 * change ("fn:write", permissions.ts): what the web app's menu and pages ask.
 */
const meOf = (staff: Staff) => ({
  staff,
  areas: areasOf(staff.roles),
  watches: watches(staff.roles),
  permissions: held(staff.roles),
});

/** With the zone the member chose (null: their device's) that the pages show dates and times in (ADR 0021, Z7). */
const meWithZone = async (db: Db, staff: Staff) => ({ ...meOf(staff), timeZone: await staffZone(db.admin, staff.id) });

/** Each app's routes with the function their guard asks for ("GET /api/…"), for test/route-access.test.ts. */
export const routeAccess = new WeakMap<object, Map<string, RouteAccess>>();

/** What the console's own registration steps share: one Auth, the cookie's name, the MCP calls and routes. */
interface AppCtx {
  config: Config;
  db: Db;
  auth: Auth;
  name: string;
  calls: McpCalls;
  routes: Map<string, RouteAccess>;
}

/** The console's API on one Fastify app: hooks, the error handler, the sign-in and every area's routes. */
export async function buildApp(config: Config, db: Db) {
  // With it, whether the portal's tables show the people's zones yet (time/person.ts).
  const [proxy] = await Promise.all([
    trustProxyOf(config.trustProxy),
    readPersonZones(db.core).catch(
      missingTableIgnored("time.person-zones", "the people's zones count as not there yet", false),
    ),
  ]);
  // The log names a request's route, never its query string: a people search carries a name or an email and the
  // purpose's note there (privacy.ts). Every line in the platform's common format, redacted as the portal's
  // (log-redaction.ts, a copy of the portal's), and every error also an event in the store (ADR 0049).
  const events = new ConsoleEvents(db.admin);
  const app = Fastify({
    logger: loggerOptions(config.logLevel, { component: "console-api", onEvent: events.record }),
    // The request's id from nginx (X-Request-Id), checked, or a new one; every line of the request names it.
    genReqId,
    logController: new LogController({ requestIdLogLabel: "requestId" }),
    trustProxy: proxy.trust,
    bodyLimit: 64 * 1024,
  });
  events.onTrouble((obj, msg) => app.log.warn(obj, msg));
  onMailLogTrouble((obj, msg) => app.log.warn(obj, msg));
  app.addHook("onClose", async () => proxy.stop());
  app.addHook("onClose", async () => events.stop());
  app.addHook("onSend", async (req, reply, payload) => {
    reply.header(REQUEST_ID_HEADER, req.id);
    return payload;
  });
  quietNotFound(app);
  const auth = new Auth(db.admin, config);
  const name = cookieName(config);
  const calls = new McpCalls();
  // What each route's guard lets in, for the MCP endpoint's list of tools.
  const routes = new Map<string, RouteAccess>();
  routeAccess.set(app, routes);
  app.addHook("onRoute", (route) => {
    const access = accessOf(route.preHandler);
    if (access) for (const method of [route.method].flat()) routes.set(`${method} ${route.url}`, access);
  });
  const ctx: AppCtx = { config, db, auth, name, calls, routes };
  registerRequestGate(app, ctx);
  registerErrorHandler(app, db);
  registerSignIn(app, ctx);
  registerAreas(app, ctx);

  return app;
}

/** Who a request is: an MCP tool call's member, nobody for the MCP endpoint, else the session cookie's. */
function registerRequestGate(app: FastifyInstance, ctx: AppCtx) {
  const { config, auth, name, calls } = ctx;
  app.decorateRequest("staff", null);
  app.decorateRequest("sessionToken", null);
  app.addHook("onRequest", async (req, reply) => {
    // A tool call of the MCP endpoint: the token's team member as they are now, never beyond the token's scope.
    const call = calls.get(req.headers[CALL_HEADER]);
    if (call) {
      if (req.routeOptions.url?.startsWith("/api/mcp"))
        return reply.code(403).send({ error: "forbidden", message: "not through a tool" });
      if (call.readOnly && req.method !== "GET" && req.method !== "HEAD")
        return reply.code(403).send({ error: "read_only_token", message: "this token may only read" });
      req.staff = call.staff;
      return;
    }
    // The MCP endpoint takes a Bearer token and no cookie: a page of another site gains nothing from
    // it, and one that names its origin must still be the console's (DNS rebinding).
    if (req.routeOptions.url === "/api/mcp") {
      if (req.headers.origin !== undefined && req.headers.origin !== config.origin) {
        return reply
          .code(403)
          .send({ error: "wrong_origin", message: "requests come from the console's own pages only" });
      }
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD" && req.headers.origin !== config.origin) {
      return reply
        .code(403)
        .send({ error: "wrong_origin", message: "requests come from the console's own pages only" });
    }
    const session = readCookie(req.headers.cookie, name);
    req.staff = await auth.current(session);
    req.sessionToken = req.staff ? (session ?? null) : null;
  });
}

/** Errors as the pages expect them: no portal yet, the console's own codes, failed fields, Fastify's 4xx. */
function registerErrorHandler(app: FastifyInstance, db: Db) {
  // On a console installed before the portal (the portal's ADR 0449) the portal's tables aren't there yet.
  const portalThere = async () => {
    const [r] = await db.core<
      { there: boolean }[]
    >`select to_regclass('public.schema_migrations') is not null as there`.catch(() => [{ there: true }]);
    return r?.there !== false;
  };
  app.setErrorHandler(async (err, req, reply) => {
    // An area that shows the portal's data, with no portal yet: it says so ("portal_outdated" from an
    // area's own check means the same there).
    const missing =
      (err as { code?: string }).code === "42P01" || (err instanceof AuthError && err.code === "portal_outdated");
    if (missing && !(await portalThere())) {
      return reply.code(503).send({
        error: "portal_missing",
        message: "the portal isn't installed yet: this area shows the portal's data",
      });
    }
    if (err instanceof AuthError)
      return reply.code(err.status).send({ ...err.extra, error: err.code, message: err.message });
    if (err instanceof z.ZodError)
      return reply.code(400).send({ error: "validation_failed", message: "check the fields" });
    // What Fastify refuses itself (broken JSON, a body over the limit, a wrong content type) keeps its
    // 4xx, never a 500.
    const status = (err as { statusCode?: number }).statusCode;
    if (status !== undefined && status >= 400 && status < 500)
      return reply
        .code(status)
        .send({ error: status === 413 ? "too_large" : "bad_request", message: "check the request" });
    // With the request's id, so the event and the journal name it (ADR 0049).
    req.log.error({ err }, "request failed");
    return reply.code(500).send({ error: "error", message: "something went wrong" });
  });
}

/** The sign-in's steps and sign-out, with a limit per address, and the health check. */
function registerSignIn(app: FastifyInstance, ctx: AppCtx) {
  const { config, auth, name } = ctx;
  const setSession = (reply: FastifyReply, token: string) =>
    reply.header(
      "set-cookie",
      `${name}=${token}; Path=/; HttpOnly; SameSite=Strict${config.secureCookies ? "; Secure" : ""}; Max-Age=${Math.floor(config.sessionMs / 1000)}`,
    );
  const answer = (reply: FastifyReply, n: Next) => {
    if (n.next !== "done") return n;
    setSession(reply, n.token);
    return { next: "done", staff: n.staff };
  };
  const client = (req: FastifyRequest) => ({ ip: req.ip ?? null, ua: req.headers["user-agent"] ?? null });

  app.get("/api/healthz", async () => ({ ok: true }));

  // The sign-in's steps, per address: a password, codes and passkeys can't be tried at speed from one
  // place (the lockout per account holds as well). In this process, like the MCP endpoint's limits.
  const signIns = new Limiter(config.authPerMinute);
  app.addHook("onRequest", async (req, reply) => {
    if (!req.url.startsWith("/api/auth/") || req.url.startsWith("/api/auth/logout")) return;
    if (!signIns.take(req.ip ?? "unknown"))
      return reply
        .code(429)
        .send({ error: "rate_limited", message: "too many sign-in attempts from here; try again in a minute" });
  });

  app.post("/api/auth/login", async (req, reply) => {
    const body = Login.parse(req.body);
    return answer(reply, await auth.login(body.email, body.password, client(req).ip));
  });
  app.post("/api/auth/password", async (req, reply) => {
    const body = NewPassword.parse(req.body);
    return answer(reply, await auth.setPassword(body.ticket, body.password));
  });
  app.post("/api/auth/enroll", async (req, reply) => {
    const body = Code.parse(req.body);
    return answer(reply, await auth.enroll(body.ticket, body.code, client(req).ip, client(req).ua));
  });
  app.post("/api/auth/totp", async (req, reply) => {
    const body = Code.parse(req.body);
    return answer(reply, await auth.totp(body.ticket, body.code, client(req).ip, client(req).ua));
  });
  // A passkey: with the ticket the second step in place of the code, without one a passwordless sign-in.
  app.post("/api/auth/passkey/options", async (req) => {
    const body = PasskeyPrompt.parse(req.body ?? {});
    return auth.passkeyOptions(body.ticket ?? null);
  });
  app.post("/api/auth/passkey", async (req, reply) => {
    const body = PasskeyStep.parse(req.body);
    const { ip, ua } = client(req);
    return answer(
      reply,
      body.ticket
        ? await auth.passkeyStep(body.ticket, body.challengeId, body.response, ip, ua)
        : await auth.passkeySignIn(body.challengeId, body.response, ip, ua),
    );
  });
  app.post("/api/auth/logout", async (req, reply) => {
    await auth.logout(readCookie(req.headers.cookie, name));
    reply.header(
      "set-cookie",
      `${name}=; Path=/; HttpOnly; SameSite=Strict${config.secureCookies ? "; Secure" : ""}; Max-Age=0`,
    );
    return { ok: true };
  });
}

/** Every area's routes, in this order; the MCP token and MCP routes last, with the routes' access map. */
function registerAreas(app: FastifyInstance, ctx: AppCtx) {
  const { config, db, calls, routes } = ctx;
  app.get("/api/me", { preHandler: guard("overview", "read") }, (req) => meWithZone(db, req.staff!));
  overviewRoutes(app, db);
  handbookRoutes(app);
  teamRoutes(app, db, config);
  // The Logs area: the console's own log, the AI chains' total outages (the portal's ADR 0547) and the platform's
  // errors and events (ADR 0049).
  for (const routes of [logRoutes, aiOutageRoutes, opsEventRoutes, opsEventAlarmRoutes, mailLogRoutes]) routes(app, db);
  accountRoutes(app, db, config);
  watchRoutes(app, db, config);
  restoreCheckRoutes(app, db, config);
  settingsRoutes(app, db, config);
  mailRoutes(app, db, config);
  operatorRoutes(app, db, config);
  organisationSignupRoutes(app, db, config);
  mascotRoutes(app, db, config);
  organisationMascotRoutes(app, db, config);
  providerRoutes(app, db, config);
  companionModelRoutes(app, db, config);
  betaCodeRoutes(app, db, config);
  for (const r of [settingsRequestRoutes, reviewModelRoutes, brandRoutes]) r(app, db, config);
  legalRoutes(app, db, config);
  slackRoutes(app, db, config);
  proxyRoutes(app, db, config);
  contentCredentialsRoutes(app, db, config);
  maintenanceRoutes(app, db, config);
  labRoutes(app, db, config);
  materialRoutes(app, db, config);
  peopleRoutes(app, db, config);
  privacyRoutes(app, db, config);
  moderationRoutes(app, db, config);
  retentionRoutes(app, db, config);
  contractRoutes(app, db, config);
  erasureRoutes(app, db, config);
  messageRoutes(app, db, config);
  communityRoutes(app, db, config);
  creativeRoutes(app, db, config);
  labReferenceRoutes(app, db, config);
  ticketRoutes(app, db, config);
  commonsRoutes(app, db, config);
  kitRoutes(app, db, config);
  for (const routes of [aiRoutes, aiStreamingRoutes, aiFallbackRoutes]) routes(app, db, config);
  for (const r of [liveProviderRoutes, liveRelayRoutes, liveRtcRoutes]) r(app, db, config);
  siteAssistantRoutes(app, db, config);
  siteAssistantKnowledgeRoutes(app, db, config);
  financeRoutes(app, db, config);
  billingRoutes(app, db, config);
  coursePointRoutes(app, db, config);
  addonRoutes(app, db, config);
  addonInvoiceRoutes(app, db, config);
  marketplaceRoutes(app, db, config);
  dsaRoutes(app, db, config);
  jobRoutes(app, db);
  hostUpdateRoutes(app, db, config);
  // Info lines on demand from the servers (ADR 0052): orders of the update helpers, read by their log shippers.
  logFetchRoutes(app, db);
  // Server → Post-quantum (ADR 0035): which connections use the post-quantum key exchange.
  pqOverviewRoutes(app, db, config);
  mcpTokenRoutes(app, db, config, routes);
  mcpRoutes(app, db, config, calls, routes);
}
