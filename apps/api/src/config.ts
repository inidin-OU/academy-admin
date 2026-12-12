/** The admin console's settings from its environment: read, checked and shaped once at start. */
import { z } from "zod";
import { developmentKeysAllowed, notOneMachine } from "./dev-keys.js";
import { checkDatabaseTls } from "./db-tls-policy.js";
import { DEFAULT_PLATFORM_TIME_ZONE, isIanaZone } from "./time/platform-zone.js";

/**
 * The admin console's settings (its own environment file, never the portal's). The console reaches
 * the portal only through the database it shares with it (ADR 0261).
 */
const Env = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  /** The console's own database role (academy_admin): its schema `admin` only, no rights in the portal's `public`. */
  DATABASE_URL: z.string().default("postgres://academy:academy@localhost:5432/academy"),
  /**
   * The role for the portal's tables (academy_admin_core): the core schema `public`, no rights on `admin`.
   * Missing only on a server whose deploy hasn't made it yet: then DATABASE_URL serves both, with a warning.
   */
  CORE_DATABASE_URL: z.string().optional(),
  /**
   * The CA of a database server of its own (the portal's install.sh, db role, ADR 0428 there): both
   * connections check PostgreSQL's certificate against it, whatever sslmode the URL says. Only the
   * database client trusts it, never NODE_EXTRA_CA_CERTS (which would trust it for every connection).
   */
  DATABASE_SSL_CA_FILE: z.string().optional(),
  /**
   * The platform's time zone, an IANA name (the portal's ADR 0535), the same as the portal's: the console sets it
   * for Node and both database connections and refuses to start when one counts in another. Default Europe/Paris.
   */
  PLATFORM_TIME_ZONE: z.string().trim().default(DEFAULT_PLATFORM_TIME_ZONE).refine(isIanaZone, "an IANA time zone"),
  /**
   * The servers whose host probe the console reads for the server status (ADR 0001): "roles@address"
   * separated by spaces, roles separated by commas ("portal,admin@10.0.0.1 db@10.0.0.2"). Written by
   * deploy/update.sh from /etc/academy/roles.env. The lab nodes' addresses come from lab_nodes too.
   */
  HOST_PROBES: z.string().optional(),
  /** The console's probe client certificate and key (deploy/update.sh makes them in /etc/academy/admin/host-probe). */
  HOST_PROBE_CERT_FILE: z.string().optional(),
  HOST_PROBE_KEY_FILE: z.string().optional(),
  HOST_PROBE_PORT: z.coerce.number().int().min(1).max(65535).default(9100),
  /**
   * Where the servers' update helpers fetch their orders (ADR 0029): "<the console's private address>:<port>",
   * written by deploy/update.sh from roles.env (port 9101). Unset: no server can be sent updates.
   */
  HOST_UPDATE_LISTEN: z.string().trim().optional(),
  /** Redis's TLS port on the database server: the console checks only that it answers with a certificate of the database server's CA. */
  REDIS_TLS_PORT: z.coerce.number().int().min(1).max(65535).default(6380),
  /**
   * The fleet's export (fleet-export.ts, the portal's ADR 0396): where /metrics answers, a loopback
   * address only (e.g. 127.0.0.1:9464). Unset: no export.
   */
  FLEET_EXPORTER_LISTEN: z.string().optional(),
  /** The portal API's readiness for the export, e.g. https://api.academy.example.com/readyz. */
  FLEET_EXPORTER_READY_URL: z.url().optional(),
  /** The certificates the export watches: role=host[:port] pairs separated by spaces (roles: portal, api, admin, content, docs, git, preview, rtc, relay, site). */
  FLEET_EXPORTER_TLS: z.string().optional(),
  /** The console's address, e.g. https://admin.academy.example.com: cookies, passkeys and the origin check. */
  ADMIN_ORIGIN: z.url().default("http://localhost:3002"),
  /** Base64 of 32 random bytes: encrypts the platform team's authenticator secrets. */
  ADMIN_DATA_KEY: z.string().optional(),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  /**
   * The proxies whose X-Forwarded-For counts, comma-separated: addresses, ranges, loopback, linklocal,
   * uniquelocal, or host names (resolved every few seconds, e.g. the Caddy container's service name with
   * Docker): nginx on the server (127.0.0.1), with Docker only the one Caddy in front of the API.
   */
  TRUST_PROXY: z.string().min(1).default("127.0.0.1"),
  /** The oldest portal migration whose tables the console works with: it refuses to start on an older core schema. */
  CORE_SCHEMA_MIN: z.string().default("0555_commission_credit_notes.sql"),
  /** Requests to the sign-in's steps (/api/auth/…) per address and minute. */
  AUTH_PER_MINUTE: z.coerce.number().int().min(1).default(30),
  /** How long a session lasts, and how long it may stay unused. */
  SESSION_HOURS: z.coerce.number().min(1).max(72).default(12),
  SESSION_IDLE_MINUTES: z.coerce
    .number()
    .min(5)
    .max(24 * 60)
    .default(120),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  /*
   * The console's own key that seals the secrets both use (CONSOLE_KMS_KEY, the portal's ADR 0442; never
   * the portal's master key): made by the console's install.sh or deploy/update.sh in a file of its own,
   * /etc/academy/keys/console-kms-key.env (deploy/keys.sh), which the unit reads after the settings.
   * Copied from the portal's settings by install.sh --portal-settings, as far as the console needs them: the
   * platform's name from its sender (MAIL_FROM; the platform's mail itself is set in the console since its
   * ADR 0002), the portal API's public address (its PUBLIC_API_URL), the lab door or whether the lab's
   * tunnel is set up, and the portal's cell (its CELL_ID).
   */
  CONSOLE_KMS_KEY: z.string().optional(),
  /**
   * The key of the platform's mail secrets alone (the console's ADR 0003): the SMTP password and the
   * Microsoft 365 secret in mail_settings. The portal and the site read it too (the site never gets
   * CONSOLE_KMS_KEY); made by the console in /etc/academy/keys/mail-settings-key.env (deploy/keys.sh).
   */
  MAIL_SETTINGS_KEY: z.string().optional(),
  /** Never the console's (ADR 0442): set, a production console refuses to start. */
  KMS_MASTER_KEY: z.string().optional(),
  MAIL_FROM: z.string().default("Academy <no-reply@academy.local>"),
  PORTAL_API_URL: z.url().optional(),
  PORTAL_LAB_TUNNEL: z.enum(["true", "false"]).default("false"),
  /** The portal's door for lab nodes in the private network (its LAB_DOOR_URL, ADR 0213 addendum). */
  PORTAL_LAB_DOOR_URL: z
    .string()
    .regex(/^https:\/\/\d{1,3}(\.\d{1,3}){3}:\d{1,5}$/)
    .optional(),
  /** The door's lab CA certificate (the portal's LAB_DOOR_CA_FILE): a paired node gets it (portal ADR 0492). */
  PORTAL_LAB_DOOR_CA_FILE: z.string().default(""),
  /** The portal's cell (its CELL_ID, with the portal's own default): which academy is the platform's own, for courses from topic kits. */
  PORTAL_CELL_ID: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/)
    .default("local-1"),
  /** The web search providers' APIs, as the portal's MOJEEK_API_URL and BRAVE_SEARCH_API_URL (tests point them elsewhere). */
  MOJEEK_API_URL: z.url().default("https://www.mojeek.com"),
  /** Termly's public API, where the legal texts are fetched from (the portal's ADR 0275; tests point it elsewhere). */
  TERMLY_API_URL: z.url().default("https://app.termly.io/api"),
  BRAVE_SEARCH_API_URL: z.url().default("https://api.search.brave.com"),
  /**
   * The AI vendors' APIs, as the portal's ANTHROPIC_API_URL, OPENAI_API_URL, MISTRAL_API_URL and
   * GEMINI_API_URL (tests point them elsewhere), and DeepL's (its DEEPL_API_URL; by default chosen by the key).
   */
  ANTHROPIC_API_URL: z.url().default("https://api.anthropic.com"),
  OPENAI_API_URL: z.url().default("https://api.openai.com"),
  MISTRAL_API_URL: z.url().default("https://api.mistral.ai"),
  GEMINI_API_URL: z.url().default("https://generativelanguage.googleapis.com"),
  DEEPL_API_URL: z.url().optional(),
  /** The public price lists the AI models' prices are synced from, and the ECB's rates (the portal's ADR 0421; tests point them elsewhere). */
  OPENROUTER_MODELS_URL: z.url().default("https://openrouter.ai/api/v1/models"),
  LITELLM_PRICES_URL: z
    .url()
    .default("https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json"),
  ECB_RATES_URL: z.url().default("https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml"),
  // The daily sync of the AI list prices fetches from OpenRouter, LiteLLM and the ECB: on by itself only in
  // production; elsewhere only with PRICE_SYNC_AUTO=true. "Sync now" in the console stays.
  PRICE_SYNC_AUTO: z.enum(["true", "false"]).optional(),
  /**
   * The payment providers' APIs, as the portal's STRIPE_API_URL, MOLLIE_API_URL, MANGOPAY_API_URL,
   * ADYEN_API_URL and VIVA_API_URL (tests point them elsewhere). Empty for Mangopay, Adyen and Viva:
   * their sandbox or live hosts, chosen by the account's mode, as in the portal.
   */
  STRIPE_API_URL: z.url().default("https://api.stripe.com"),
  MOLLIE_API_URL: z.url().default("https://api.mollie.com"),
  MANGOPAY_API_URL: z.string().default(""),
  ADYEN_API_URL: z.string().default(""),
  VIVA_API_URL: z.string().default(""),
});

/** The settings as Env reads them. */
type EnvValues = z.infer<typeof Env>;

/**
 * The refusals before any key is read: a console that is no server must be on this machine, and a production
 * console brings its own data key and never the portal's master key.
 */
function refuseUnsafe(env: NodeJS.ProcessEnv, e: EnvValues, production: boolean): void {
  // The known development key only for a console on this machine, by the rule the portal has too
  // (dev-keys.ts, docs/development-keys.md): its databases and its address on
  // localhost. Anywhere else it is a server, which must say NODE_ENV=production and bring its own key.
  const local = developmentKeysAllowed({
    mode: env.NODE_ENV,
    databases: [e.DATABASE_URL, e.CORE_DATABASE_URL ?? e.DATABASE_URL],
    redis: [],
    origins: [e.ADMIN_ORIGIN],
  });
  if (!production && !local) throw new Error(notOneMachine(env.NODE_ENV));
  // A database on another machine only with its certificate checked (portal ADR 0615).
  checkDatabaseTls(e);
  if (!e.ADMIN_DATA_KEY && production) throw new Error("ADMIN_DATA_KEY is required in production");
  // The portal's master key opens every organisation's data key and the portal's own secrets: the
  // console holds its own key instead (the portal's ADR 0442).
  if (e.KMS_MASTER_KEY && production) {
    throw new Error(
      "KMS_MASTER_KEY must not be in the console's settings (portal ADR 0442): the console holds CONSOLE_KMS_KEY; its deploy removes the master key",
    );
  }
}

/** The console's own key, the mail secrets' key and the data key, each checked for its 32 bytes. */
function keysOf(e: EnvValues): { consoleKey: Buffer | null; mailKey: Buffer | null; dataKey: Buffer } {
  const consoleKey = e.CONSOLE_KMS_KEY ? Buffer.from(e.CONSOLE_KMS_KEY, "base64") : null;
  if (consoleKey && consoleKey.length !== 32) throw new Error("CONSOLE_KMS_KEY must be base64 of 32 bytes");
  const mailKey = e.MAIL_SETTINGS_KEY ? Buffer.from(e.MAIL_SETTINGS_KEY, "base64") : null;
  if (mailKey && mailKey.length !== 32) throw new Error("MAIL_SETTINGS_KEY must be base64 of 32 bytes");
  if (mailKey && consoleKey?.equals(mailKey))
    throw new Error("MAIL_SETTINGS_KEY must differ from CONSOLE_KMS_KEY: the site has the mail key");
  const dataKey = Buffer.from(e.ADMIN_DATA_KEY ?? Buffer.alloc(32, 1).toString("base64"), "base64");
  if (dataKey.length !== 32) throw new Error("ADMIN_DATA_KEY must be base64 of 32 bytes");
  return { consoleKey, mailKey, dataKey };
}

/** Reads and checks the console's settings from the environment; throws on a setting it can't run with. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const e = Env.parse(env);
  const production = e.NODE_ENV === "production";
  const origin = new URL(e.ADMIN_ORIGIN);
  refuseUnsafe(env, e, production);
  const { consoleKey, mailKey, dataKey } = keysOf(e);
  return {
    production,
    databaseUrl: e.DATABASE_URL,
    coreDatabaseUrl: e.CORE_DATABASE_URL || e.DATABASE_URL,
    databaseCaFile: e.DATABASE_SSL_CA_FILE || undefined,
    hostProbes: {
      servers: parseHostProbes(e.HOST_PROBES),
      certFile: e.HOST_PROBE_CERT_FILE || null,
      keyFile: e.HOST_PROBE_KEY_FILE || null,
      port: e.HOST_PROBE_PORT,
      redisTlsPort: e.REDIS_TLS_PORT,
      updateListen: e.HOST_UPDATE_LISTEN || null,
    },
    fleetExport: {
      listen: e.FLEET_EXPORTER_LISTEN || null,
      readyUrl: e.FLEET_EXPORTER_READY_URL || null,
      tls: e.FLEET_EXPORTER_TLS,
    },
    /** True while CORE_DATABASE_URL is missing and one role does both (the old setup). */
    singleRole: !e.CORE_DATABASE_URL,
    origin: origin.origin,
    /** Secure cookies (and their __Host- name) whenever the console is served over HTTPS. */
    secureCookies: origin.protocol === "https:",
    dataKey,
    host: e.HOST,
    port: e.PORT,
    trustProxy: e.TRUST_PROXY,
    coreSchemaMin: e.CORE_SCHEMA_MIN,
    authPerMinute: e.AUTH_PER_MINUTE,
    sessionMs: e.SESSION_HOURS * 3_600_000,
    idleMs: e.SESSION_IDLE_MINUTES * 60_000,
    logLevel: e.LOG_LEVEL,
    /** The console's own key (CONSOLE_KMS_KEY, 32 bytes, portal ADR 0442), or null: then it can't seal or open the secrets both use. */
    consoleKey,
    /** The mail secrets' key (MAIL_SETTINGS_KEY, 32 bytes, ADR 0003), or null: then the Mail page can't seal and nothing sends. */
    mailKey,
    mail: {
      siteName: /^\s*"?([^"<]+?)"?\s*</.exec(e.MAIL_FROM)?.[1] ?? "Academy",
    },
    /** The portal API's public address, e.g. https://api.academy.example.com: where Slack and new lab nodes reach it. */
    portalApiUrl: e.PORTAL_API_URL?.replace(/\/$/, "") ?? null,
    /** Whether the portal has its tunnel to remote lab nodes (its LAB_TUNNEL_ENDPOINT and LAB_TUNNEL_HUB_KEY). */
    labTunnel: e.PORTAL_LAB_TUNNEL === "true",
    /**
     * The portal's door for our lab nodes in the private network (its LAB_DOOR_URL with its lab CA), or
     * null. With it, new nodes join through the door with TLS; the tunnel is only a self-hoster's way.
     */
    labDoor: e.PORTAL_LAB_DOOR_URL ?? null,
    /** The file of the door's lab CA certificate, which a node pairing with the console gets (portal ADR 0492); "" none. */
    labDoorCaFile: e.PORTAL_LAB_DOOR_CA_FILE,
    /** The portal's cell: its platform academy (personal_academies) gets the draft courses made from topic kits. */
    portalCellId: e.PORTAL_CELL_ID,
    /** Where the platform's Termly policies are fetched from. */
    termlyUrl: e.TERMLY_API_URL.replace(/\/$/, ""),
    /** Where the platform's web search accounts are checked and tried. */
    search: { mojeekUrl: e.MOJEEK_API_URL.replace(/\/$/, ""), braveUrl: e.BRAVE_SEARCH_API_URL.replace(/\/$/, "") },
    /** Where the platform's AI providers are checked and their models and voices listed. */
    ai: {
      anthropicUrl: e.ANTHROPIC_API_URL.replace(/\/$/, ""),
      openaiUrl: e.OPENAI_API_URL.replace(/\/$/, ""),
      mistralUrl: e.MISTRAL_API_URL.replace(/\/$/, ""),
      geminiUrl: e.GEMINI_API_URL.replace(/\/$/, ""),
      /** Null: api.deepl.com, or api-free.deepl.com for a free key (":fx"). */
      deeplUrl: e.DEEPL_API_URL ? e.DEEPL_API_URL.replace(/\/$/, "") : null,
    },
    prices: { openrouter: e.OPENROUTER_MODELS_URL, litellm: e.LITELLM_PRICES_URL, ecb: e.ECB_RATES_URL },
    priceSyncAuto: e.PRICE_SYNC_AUTO ? e.PRICE_SYNC_AUTO === "true" : production,
    /** Where the platform's payment accounts are checked (empty: the provider's own host for the account's mode). */
    payments: {
      stripeUrl: e.STRIPE_API_URL.replace(/\/$/, ""),
      mollieUrl: e.MOLLIE_API_URL.replace(/\/$/, ""),
      mangopayUrl: e.MANGOPAY_API_URL.replace(/\/$/, ""),
      adyenUrl: e.ADYEN_API_URL.replace(/\/$/, ""),
      vivaUrl: e.VIVA_API_URL.replace(/\/$/, ""),
    },
  };
}
/** The console's settings as loadConfig returns them. */
export type Config = ReturnType<typeof loadConfig>;

/** HOST_PROBES: "portal,admin@10.0.0.1 db@10.0.0.2" → one entry per address, its roles in order. */
export function parseHostProbes(raw: string | undefined): { address: string; roles: string[] }[] {
  const out = new Map<string, string[]>();
  for (const entry of (raw ?? "").trim().split(/\s+/).filter(Boolean)) {
    const m = /^([a-z]+(?:,[a-z]+)*)@(\d{1,3}(?:\.\d{1,3}){3})$/.exec(entry);
    if (!m) throw new Error(`HOST_PROBES: "${entry}" is not roles@address`);
    const roles = out.get(m[2]!) ?? [];
    for (const r of m[1]!.split(",")) if (!roles.includes(r)) roles.push(r);
    out.set(m[2]!, roles);
  }
  return [...out].map(([address, roles]) => ({ address, roles }));
}
