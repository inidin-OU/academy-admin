/**
 * What the AI routes (ai.ts and ai/*-routes.ts) share: the core database, the audit log, the route options by
 * right, the vendors' addresses, sealing keys with the console's own key, and finding a provider and its key.
 */
import { Auth, AuthError } from "../auth.js";
import { VENDOR_NAMES, type AiModelRole, type AiVendor } from "../ai-catalog.js";
import { checkServerEndpoint, vendorBase, type Caller } from "../ai-providers.js";
import { connection, setupView, type ConnectionRow, type Tx } from "../ai-setup.js";
import type { Config } from "../config.js";
import type { Db } from "../db.js";
import { guard } from "../guard.js";
import { openSecret, sealSecret } from "../org-audit.js";

/** Where a provider is: its vendor and, for an own server or a region, its address. */
export type Server = Pick<ConnectionRow, "vendor" | "endpoint">;
/** A request the team has to correct: 400 with the field and what is wrong. */
export const bad = (message: string) => new AuthError(400, "validation_failed", message);

/** A key never goes into a message the team sees or the check keeps. */
export const scrub = (text: string, key: string | null | undefined) =>
  key && key.length >= 8 ? text.split(key).join("…") : text;

/** Checks every model given with the vendor; resolves to the account's name where a check reads one. */
export type CheckAll = (
  c: Server,
  key: string | null,
  chosen: Partial<Record<AiModelRole, string>>,
  voice?: string | null,
) => Promise<string | null>;

/** Builds the shared context once. */
export function openAi(db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("ai", "read") };
  const write = { preHandler: guard("ai", "write") };
  const caller: Caller = { urls: config.ai, production: config.production };
  const master = () => {
    if (!config.consoleKey)
      throw new AuthError(409, "no_console_key", "the console can't seal the key (CONSOLE_KMS_KEY)");
    return config.consoleKey;
  };
  /** As the portal's AiKeys for the platform: base64 of the sealed bytes. */
  const seal = (plain: string) => sealSecret(master(), plain).toString("base64");
  const open = (stored: string) => openSecret(master(), Buffer.from(stored, "base64"));
  const opened = (c: ConnectionRow) => (c.apiKey ? open(c.apiKey) : null);

  const view = async () => ({ ai: await setupView(sql) });
  async function load(tx: Tx, id: string): Promise<ConnectionRow> {
    const c = await connection(tx, id);
    if (!c) throw new AuthError(404, "not_found", "no such AI provider");
    return c;
  }

  /** Where a provider's embeddings are: its own address, else the vendor's. */
  const embeddingsUrl = (c: Server) => c.endpoint ?? vendorBase(config.ai, c.vendor) ?? config.ai.openaiUrl;

  /**
   * An own server's address is checked like the portal checks it; a vendor's API needs none for its
   * language models, ElevenLabs only for an account with data residency in the EU (portal ADR 0436).
   */
  async function endpointOf(vendor: AiVendor, raw: string | null | undefined): Promise<string | null> {
    if (!raw) {
      if (vendor === "compatible") throw bad("endpoint: an own server needs its address");
      if (vendor === "azure")
        throw bad(
          "endpoint: Azure AI Speech needs its region's address, e.g. https://westeurope.api.cognitive.microsoft.com",
        );
      return null;
    }
    return checkServerEndpoint(raw, config.production);
  }

  const given = (m: Partial<Record<AiModelRole, string | null>> | undefined) =>
    Object.fromEntries(Object.entries(m ?? {}).filter(([, v]) => typeof v === "string")) as Partial<
      Record<AiModelRole, string>
    >;

  /** The provider (and key) a list is for: a stored one by id, or a new one's vendor, address and key. */
  async function serverOf(
    body: { connectionId?: string; vendor?: AiVendor; endpoint?: string; apiKey?: string },
    needsKey: boolean,
  ): Promise<{ server: Server; key: string | null }> {
    if (body.connectionId) {
      const c = await load(sql, body.connectionId);
      return { server: c, key: body.apiKey ?? opened(c) };
    }
    if (!body.vendor) throw bad("vendor: Required");
    const server = { vendor: body.vendor, endpoint: await endpointOf(body.vendor, body.endpoint) };
    if (needsKey && body.vendor !== "compatible" && !body.apiKey)
      throw bad(`apiKey: ${VENDOR_NAMES[body.vendor]} needs a key`);
    return { server, key: body.apiKey ?? null };
  }

  return {
    db,
    config,
    sql,
    auth,
    read,
    write,
    caller,
    master,
    seal,
    open,
    opened,
    view,
    load,
    embeddingsUrl,
    endpointOf,
    given,
    serverOf,
  };
}

/** The context as openAi builds it. */
export type AiBase = ReturnType<typeof openAi>;
/** The context the route files get: openAi's, and the check of a provider's models. */
export type AiContext = AiBase & { checkAll: CheckAll };
