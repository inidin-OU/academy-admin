/**
 * Organisations → an organisation → AI → Review model (the portal's ADR 0486): a review model the
 * platform runs for the organisation on a vLLM, Ollama or llama.cpp server in its own network. The
 * console sets it in the portal's knowledge_review_managed: the address (a private one is fine here,
 * unlike in the organisation's own set-up), the key sealed with the console's key, the model and,
 * for a certificate of an internal authority, that authority's certificate. The server is checked
 * first as the portal checks it. The organisation sees only the model and switches it on and off;
 * its switch is shown here and stays the organisation's.
 */
import { createHash } from "node:crypto";
import https from "node:https";
import { isIP } from "node:net";
import tls from "node:tls";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { openSecret, orgAudit, sealSecret } from "./org-audit.js";
import { thirdPartyTls } from "./pq-tls.js";
import { debugIgnored } from "./ignored.js";

const Id = z.object({ id: z.uuid() });
const Pem = z
  .string()
  .trim()
  .max(20_000)
  .regex(/^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----$/, "a PEM certificate");
const Save = z.object({
  url: z.url().max(500),
  /** Left out: the key set stays. */
  apiKey: z.string().trim().min(8).max(500).optional(),
  model: z.string().trim().min(1).max(200),
  /** The internal authority's certificate; null: the public ones; left out: as set. */
  caCert: Pem.nullable().optional(),
});

type Server = "vllm" | "ollama" | "llamacpp";
interface Row {
  baseUrl: string;
  apiKey: string | null;
  model: string;
  caCert: string | null;
  server: Server | null;
  address: string | null;
  certSha256: string | null;
  state: "ok" | "changed" | "failed";
  checkError: string | null;
  checkedAt: Date | null;
  orgEnabled: boolean;
  orgSwitchedAt: Date | null;
  orgSwitchedBy: string | null;
  setBy: string | null;
  setAt: Date;
}

/** What the platform's team sees: all of it but the key. */
const view = (r: Row) => ({
  url: r.baseUrl,
  model: r.model,
  server: r.server,
  address: r.address,
  certificate: r.certSha256 ? r.certSha256.slice(0, 16) : null,
  hasKey: Boolean(r.apiKey),
  hasCa: Boolean(r.caCert),
  state: r.state,
  error: r.checkError,
  checkedAt: r.checkedAt?.toISOString() ?? null,
  setBy: r.setBy,
  setAt: r.setAt.toISOString(),
  enabled: r.orgEnabled,
  switchedAt: r.orgSwitchedAt?.toISOString() ?? null,
  switchedBy: r.orgSwitchedBy,
});

/** The server's root: the address without a trailing /v1 and slashes (as the portal keeps it). */
export const rootOf = (url: string) => url.replace(/\/+$/, "").replace(/\/v1$/, "");

/** https, no credentials, query or fragment in the address. */
export function checkUrl(raw: string): URL {
  const u = new URL(raw);
  if (u.protocol !== "https:") throw new AuthError(422, "https_required", "the review model needs an https address");
  if (u.username || u.password || u.search || u.hash)
    throw new AuthError(422, "address_invalid", "give the server's address only: the key goes in its own field");
  return u;
}

/** What the console saw of a review model's server. */
export interface Seen {
  server: Server;
  address: string;
  certSha256: string;
}

/** How a check reaches the server; tests give their own. */
export interface ReviewIo {
  json(url: string, apiKey: string | null, ca: string | null): Promise<{ status: number; body: unknown }>;
  tls(host: string, port: number, ca: string | null): Promise<{ address: string; certSha256: string }>;
}

/** How a name becomes its addresses (net's lookup option); tests give their own. */
export type Lookup = NonNullable<tls.ConnectionOptions["lookup"]>;

/**
 * Why a connection failed. When every address of a name fails, Node gives an AggregateError
 * without a message of its own: then the attempts' messages, or its code.
 */
export function reason(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  if (err.message) return err.message;
  const each = err instanceof AggregateError ? err.errors.map((e) => (e instanceof Error ? e.message : String(e))) : [];
  return each.filter(Boolean).join("; ") || ((err as { code?: string }).code ?? "no answer");
}

/**
 * The checks' way out. Both connect by the name and try its addresses one after the other, IPv6
 * and IPv4 alike (Node's autoSelectFamily), so a server that answers on one of them is reached
 * however the name resolves; the address kept is the one the certificate was seen on. TLS 1.3 with
 * the post-quantum hybrid first (ADR 0030): the server may be the organisation's own.
 */
export function reviewIo(resolve?: Lookup): ReviewIo {
  const via = thirdPartyTls({ autoSelectFamily: true, ...(resolve ? { lookup: resolve } : {}) });
  return {
    json: (url, apiKey, ca) =>
      new Promise((done, reject) => {
        const req = https.request(
          url,
          {
            method: "GET",
            headers: { accept: "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
            timeout: 15_000,
            ...via,
            ...(ca ? { ca } : {}),
          },
          (res) => {
            const chunks: Buffer[] = [];
            let size = 0;
            res.on("data", (c: Buffer) => {
              size += c.length;
              if (size > 1_000_000) res.destroy(new Error("the answer is too large"));
              else chunks.push(c);
            });
            res.on("end", () => {
              let body: unknown = null;
              try {
                body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
              } catch {
                body = null;
              }
              done({ status: res.statusCode ?? 0, body });
            });
            res.on("error", reject);
          },
        );
        req.on("timeout", () => req.destroy(new Error("timeout")));
        req.on("error", reject);
        req.end();
      }),
    tls: (host, port, ca) =>
      new Promise((done, reject) => {
        const socket = tls.connect(
          { host, port, servername: isIP(host) ? undefined : host, timeout: 10_000, ...via, ...(ca ? { ca } : {}) },
          () => {
            const raw = socket.getPeerCertificate().raw;
            const address = socket.remoteAddress ?? host;
            socket.end();
            done({ address, certSha256: createHash("sha256").update(raw).digest("hex") });
          },
        );
        socket.on("error", reject);
        socket.on("timeout", () => socket.destroy(new Error("timeout")));
      }),
  };
}

const defaultIo: ReviewIo = reviewIo();

/** As the portal's probe: it lists the model and is vLLM, Ollama or llama.cpp; its address and certificate as seen now. */
export async function probe(
  input: { url: string; apiKey: string | null; model: string; ca: string | null },
  io: ReviewIo = defaultIo,
): Promise<Seen> {
  const u = checkUrl(input.url);
  const root = rootOf(input.url);
  const models = await io.json(`${root}/v1/models`, input.apiKey, input.ca).catch((err: unknown) => {
    throw new AuthError(422, "unreachable", `the server could not be reached: ${reason(err)}`);
  });
  if (models.status === 401 || models.status === 403)
    throw new AuthError(422, "unauthorised", "the server refused the key");
  if (models.status !== 200) throw new AuthError(422, "unreachable", `the server answered ${models.status}`);
  const list = ((models.body as { data?: { id?: string; owned_by?: string }[] })?.data ?? []).filter(Boolean);
  if (!list.some((m) => m.id === input.model))
    throw new AuthError(422, "model_missing", `the server doesn't offer the model ${input.model}`);
  const answers = async (path: string, test: (b: Record<string, unknown>) => boolean) => {
    const r = await io
      .json(`${root}${path}`, input.apiKey, input.ca)
      .catch(debugIgnored("review-models.probe", "a path the server doesn't answer counts as not offered", null));
    return (
      r?.status === 200 && typeof r.body === "object" && r.body !== null && test(r.body as Record<string, unknown>)
    );
  };
  const owner = list[0]?.owned_by?.toLowerCase();
  const server: Server | null =
    owner === "vllm"
      ? "vllm"
      : owner === "llamacpp" || owner === "llama.cpp"
        ? "llamacpp"
        : (await answers("/api/version", (b) => typeof b.version === "string"))
          ? "ollama"
          : (await answers("/version", (b) => typeof b.version === "string"))
            ? "vllm"
            : (await answers("/props", (b) => "default_generation_settings" in b))
              ? "llamacpp"
              : null;
  if (!server) throw new AuthError(422, "server_unknown", "the server is neither vLLM, Ollama nor llama.cpp");
  const seen = await io
    .tls(u.hostname.replace(/^\[|\]$/g, ""), u.port ? Number(u.port) : 443, input.ca)
    .catch((err: unknown) => {
      throw new AuthError(422, "unreachable", `TLS failed: ${reason(err)}`);
    });
  return { server, ...seen };
}

/** The team member the guard let through. */
function signedIn<T>(staff: T | null | undefined): T {
  if (!staff) throw new AuthError(401, "not_signed_in", "sign in first");
  return staff;
}

/** The portal before its migration 0514: no review models run by the platform yet. */
const missing = (err: unknown) => ["42P01", "42703"].includes((err as { code?: string }).code ?? "");

/** The routes of an organisation's review model. */
export function reviewModelRoutes(app: FastifyInstance, db: Db, config: Config, io: ReviewIo = defaultIo) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("organisations.reviewModel", "read") };
  const write = { preHandler: guard("organisations.reviewModel", "write") };
  const key = () => {
    if (!config.consoleKey)
      throw new AuthError(409, "no_console_key", "the console can't seal the key (CONSOLE_KMS_KEY)");
    return config.consoleKey;
  };
  const row = async (tenantId: string) => {
    const [r] = await sql<Row[]>`
      select m.base_url, m.api_key, m.model, m.ca_cert, m.server, m.address, m.cert_sha256, m.state, m.check_error, m.checked_at,
        m.org_enabled, m.org_switched_at, u.name as org_switched_by, m.set_by, m.set_at
      from knowledge_review_managed m left join users u on u.id = m.org_switched_by
      where m.tenant_id = ${tenantId}
    `;
    return r ?? null;
  };
  /** The row just written or checked. */
  const set = async (tenantId: string) => {
    const r = await row(tenantId);
    if (!r) throw new AuthError(404, "not_found", "the platform runs no review model for this organisation");
    return r;
  };
  const organisation = async (id: string) => {
    const [t] = await sql<{ id: string }[]>`select id from tenants where id = ${id}`;
    if (!t) throw new AuthError(404, "not_found", "no such organisation");
  };

  app.get<{ Params: { id: string } }>("/api/organisations/:id/review-model", read, async (req) => {
    const { id } = Id.parse(req.params);
    try {
      const r = await row(id);
      return { available: true, model: r ? view(r) : null };
    } catch (err) {
      if (missing(err)) return { available: false, model: null };
      throw err;
    }
  });

  app.put<{ Params: { id: string } }>("/api/organisations/:id/review-model", write, async (req) => {
    const { id } = Id.parse(req.params);
    const staff = signedIn(req.staff);
    const body = Save.parse(req.body);
    await organisation(id);
    const before = await row(id);
    const apiKey = body.apiKey ?? (before?.apiKey ? openSecret(key(), Buffer.from(before.apiKey, "base64")) : null);
    const ca = body.caCert === undefined ? (before?.caCert ?? null) : body.caCert;
    const seen = await probe({ url: body.url, apiKey, model: body.model, ca }, io);
    const sealed = apiKey ? sealSecret(key(), apiKey).toString("base64") : null;
    const by = staff.email;
    // A new one starts on; one set again keeps the organisation's switch.
    await sql`
      insert into knowledge_review_managed (tenant_id, base_url, api_key, model, ca_cert, server, address, cert_sha256, state,
        check_error, checked_at, set_by, set_at, updated_at)
      values (${id}, ${rootOf(body.url)}, ${sealed}, ${body.model}, ${ca}, ${seen.server}, ${seen.address}, ${seen.certSha256}, 'ok',
        null, now(), ${by}, now(), now())
      on conflict (tenant_id) do update set base_url = excluded.base_url, api_key = excluded.api_key, model = excluded.model,
        ca_cert = excluded.ca_cert, server = excluded.server, address = excluded.address, cert_sha256 = excluded.cert_sha256,
        state = 'ok', check_error = null, checked_at = now(), set_by = excluded.set_by, set_at = now(), updated_at = now()
    `;
    // The organisation's log names the model and the server software, not the address.
    await orgAudit(sql, { tenantId: id, staff }, "knowledge_review_managed_set", `tenant:${id}`, {
      model: body.model,
      server: seen.server,
    });
    await auth.audit(staff.id, "organisation_review_model_set", { id, server: seen.server }, req.ip);
    return { model: view(await set(id)) };
  });

  app.post<{ Params: { id: string } }>("/api/organisations/:id/review-model/check", write, async (req) => {
    const { id } = Id.parse(req.params);
    const r = await row(id);
    if (!r) throw new AuthError(404, "not_found", "the platform runs no review model for this organisation");
    const apiKey = r.apiKey ? openSecret(key(), Buffer.from(r.apiKey, "base64")) : null;
    let state: Row["state"] = "ok";
    let error: string | null = null;
    try {
      const seen = await probe({ url: r.baseUrl, apiKey, model: r.model, ca: r.caCert }, io);
      if (seen.server !== r.server) [state, error] = ["changed", "the server software changed since it was set"];
      else
        await sql`update knowledge_review_managed set address = ${seen.address}, cert_sha256 = ${seen.certSha256} where tenant_id = ${id}`;
    } catch (err) {
      state = "failed";
      error = err instanceof Error ? err.message.slice(0, 300) : String(err);
    }
    await sql`
      update knowledge_review_managed set state = ${state}, check_error = ${error}, checked_at = now(), updated_at = now()
      where tenant_id = ${id}
    `;
    return { model: view(await set(id)) };
  });

  app.delete<{ Params: { id: string } }>("/api/organisations/:id/review-model", write, async (req) => {
    const { id } = Id.parse(req.params);
    const staff = signedIn(req.staff);
    const rows = await sql`delete from knowledge_review_managed where tenant_id = ${id} returning tenant_id`;
    if (!rows.length) throw new AuthError(404, "not_found", "the platform runs no review model for this organisation");
    await orgAudit(sql, { tenantId: id, staff }, "knowledge_review_managed_removed", `tenant:${id}`);
    await auth.audit(staff.id, "organisation_review_model_removed", { id }, req.ip);
    return { ok: true };
  });
}
