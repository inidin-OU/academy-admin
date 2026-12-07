/*
 * How the portal signs Content Credentials (C2PA) on AI media (the portal's ADR 0364): the mode, the
 * signing key in a key service with the access to it, the certificate chain, a time-stamp authority
 * and compression. The server has no shell access, so all of it is set here, kept in the portal's
 * `platform_content_credentials_settings`, and read by the portal within a minute; the portal writes
 * back what it made of it. The console never calls the portal: what it wants from it (a certificate
 * request signed by the key, a test chain) it asks for in the row.
 *
 * No private signing key is entered here, ever: the key is made in the key service and stays there.
 * What is secret is the access to that service and a time-stamp authority's API key; both are sealed
 * with the console's own key (portal ADR 0442) and never shown again. Only the platform's admins change anything;
 * the operations team reads what is set.
 *
 * The parts are in content-credentials/: the checks of what is entered (checks.ts) and the forms (forms.ts).
 */
import { X509Certificate } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { sealSecret } from "./org-audit.js";
import { bad, checkAccess, checkChain, outbound } from "./content-credentials/checks.js";
import { PostRequest, PutChain, PutSettings } from "./content-credentials/forms.js";

export { checkChain } from "./content-credentials/checks.js";
export type { CheckedChain } from "./content-credentials/checks.js";
export { PostRequest, PutChain, PutSettings } from "./content-credentials/forms.js";

interface Row {
  mode: "test" | "production" | "off";
  keySource: "server" | "okms";
  okmsEndpoint: string | null;
  okmsId: string | null;
  okmsKeyId: string | null;
  okmsClientCert: string | null;
  hasClientKey: boolean;
  certChain: string | null;
  certIsTest: boolean;
  tsaUrl: string | null;
  hasTsaHeader: boolean;
  compress: boolean;
  ingestSigned: boolean;
  updatedAt: Date;
  csrRequestedAt: Date | null;
  csrSubject: { country?: string; organization?: string; commonName?: string; organizationalUnit?: string } | null;
  csrPem: string | null;
  csrMadeAt: Date | null;
  csrError: string | null;
  testChainRequestedAt: Date | null;
  testChainError: string | null;
  loadedFor: Date | null;
  loadedAt: Date | null;
  loadError: string | null;
  keyProtection: string | null;
  certSubject: string | null;
  certIssuer: string | null;
  certNotAfter: Date | null;
  timeStampsMissed: number;
  statusAt: Date | null;
  samplesRequestedAt: Date | null;
  samplesMadeAt: Date | null;
  samplesError: string | null;
}

/** A file of the portal's self-test (its ADR 0367), without the file itself. */
interface Sample {
  format: string;
  mediaType: string;
  hasFile: boolean;
  bytes: number;
  outcome: string | null;
  state: string | null;
  signer: string | null;
  saysAi: boolean | null;
  timeStamped: boolean | null;
  version: string | null;
  error: string | null;
  madeAt: Date;
}
/** The self-test's samples and their file endings; the last two open a file (the portal's ADR 0372). */
const SAMPLE_FORMATS: Record<string, string> = {
  png: "png",
  jpeg: "jpg",
  mp4: "mp4",
  mp3: "mp3",
  wav: "wav",
  pdf: "pdf",
  "png-upload": "png",
  "jpeg-derived": "jpg",
  m4a: "m4a",
  "mp4-cut": "mp4",
  "mp3-cut": "mp3",
};

interface LogGroup {
  kind: string;
  generator: string;
  mediaType: string | null;
  cameState: string | null;
  cameSigner: string | null;
  cameAi: boolean | null;
  outcome: string;
  files: number;
  last: Date;
  reason: string | null;
}
interface LogLine {
  at: Date;
  kind: string;
  generator: string;
  mediaType: string | null;
  bytes: string;
  cameState: string | null;
  cameSigner: string | null;
  cameAi: boolean | null;
  outcome: string;
  reason: string | null;
  mode: string;
  keySource: string;
}

/** The portal not yet migrated to its 0410 (it is deployed before the console, not always at once). */
const notYet = (err: unknown) => {
  if (["42P01", "42703"].includes((err as { code?: string }).code ?? ""))
    throw new AuthError(
      409,
      "portal_outdated",
      "update the portal first: it keeps these settings (its migration 0410)",
    );
  throw err;
};

/** The same moment, to the millisecond: the database keeps times finer than they travel. */
const same = (a: Date | null, b: Date | null) => !!a && !!b && Math.abs(a.getTime() - b.getTime()) < 2;

/** The routes of Platform → Content Credentials: the signing settings, the chain, requests to the portal, the log. */
export function contentCredentialsRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = credentialsContext(db, config);
  registerSettings(app, ctx);
  registerRequests(app, ctx);
  registerLog(app, ctx);
}

/** What the Content Credentials routes share: built once per registration, before the first route. */
function credentialsContext(db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const adminsOnly = (what: string) => guard("contentCredentials", "write", `only the platform's admins ${what}`);
  const sealed = (secret: string) => {
    if (!config.consoleKey)
      throw new AuthError(409, "no_console_key", "the console can't seal a key for the portal (CONSOLE_KMS_KEY)");
    return sealSecret(config.consoleKey, secret);
  };

  const view = async () => {
    const [r] = await sql<Row[]>`
      select mode, key_source, okms_endpoint, okms_id, okms_key_id, okms_client_cert, okms_client_key is not null as has_client_key,
             cert_chain, cert_is_test, tsa_url, tsa_header is not null as has_tsa_header, compress, ingest_signed, updated_at,
             csr_requested_at, csr_subject, csr_pem, csr_made_at, csr_error, test_chain_requested_at, test_chain_error,
             loaded_for, loaded_at, load_error, key_protection, cert_subject, cert_issuer, cert_not_after, time_stamps_missed, status_at,
             samples_requested_at, samples_made_at, samples_error
      from platform_content_credentials_settings`.catch(notYet);
    if (!r) return { settings: null };
    const samples = await sql<Sample[]>`
      select format, media_type, data is not null as has_file, bytes, outcome, state, signer, says_ai, time_stamped, version, error, made_at
      from platform_content_credentials_samples
      order by array_position(array['png', 'jpeg', 'mp4', 'mp3', 'wav', 'pdf', 'm4a', 'png-upload', 'jpeg-derived', 'mp4-cut', 'mp3-cut'], format)`.catch(
      notYet,
    );
    return { settings: settingsOf(r, samples) };
  };

  return { sql, auth, adminsOnly, sealed, view };
}

type CredentialsContext = ReturnType<typeof credentialsContext>;

/** The settings as they are, setting them, and putting in the certificate chain. */
function registerSettings(app: FastifyInstance, ctx: CredentialsContext) {
  const { sql, auth, adminsOnly, view } = ctx;
  app.get("/api/content-credentials", { preHandler: guard("contentCredentials", "read") }, view);

  app.put(
    "/api/content-credentials",
    { preHandler: adminsOnly("set how the portal signs"), bodyLimit: 96 * 1024 },
    async (req) => putSettings(ctx, req),
  );

  /** The certificate chain a certification authority returned for the key in the key service. */
  app.put(
    "/api/content-credentials/chain",
    { preHandler: adminsOnly("put in the certificate chain"), bodyLimit: 64 * 1024 },
    async (req) => {
      const c = checkChain(PutChain.parse(req.body).certChain);
      const rows = await sql`
      update platform_content_credentials_settings set cert_chain = ${c.chain}, cert_is_test = false, updated_at = now(), loaded_for = null, loaded_at = null, load_error = null
      where key_source = 'okms'`.catch(notYet);
      if (!rows.count) throw bad("set the key service up first: the chain belongs to the key in it");
      await auth.audit(
        req.staff!.id,
        "content_credentials_chain_set",
        { subject: c.subject, issuer: c.issuer, notAfter: c.notAfter.toISOString() },
        req.ip,
      );
      return view();
    },
  );
}

/** Requests to the portal: a test chain, a certificate request, the self-test, and the self-test's files. */
function registerRequests(app: FastifyInstance, ctx: CredentialsContext) {
  const { sql, auth, adminsOnly, view } = ctx;
  /** Asks the portal for a test chain for the key in the key service (its own throwaway authority). */
  app.post(
    "/api/content-credentials/test-chain",
    { preHandler: adminsOnly("have a test certificate made") },
    async (req) => {
      const rows = await sql`
      update platform_content_credentials_settings set test_chain_requested_at = now(), test_chain_error = null where key_source = 'okms' and mode <> 'production'`.catch(
        notYet,
      );
      if (!rows.count) throw bad("a test certificate needs the key service set up, and a mode other than production");
      await auth.audit(req.staff!.id, "content_credentials_test_chain_asked", {}, req.ip);
      return view();
    },
  );

  /** Asks the portal for a certificate request for the key, signed in the key service, to hand to a certification authority. */
  app.post(
    "/api/content-credentials/request",
    { preHandler: adminsOnly("have a certificate request made") },
    async (req) => {
      const subject = PostRequest.parse(req.body);
      const rows = await sql`
      update platform_content_credentials_settings
      set csr_requested_at = now(), csr_subject = ${sql.json(subject)}, csr_pem = null, csr_error = null, csr_made_at = null
      where key_source = 'okms'`.catch(notYet);
      if (!rows.count) throw bad("a certificate request needs the key service set up first");
      await auth.audit(req.staff!.id, "content_credentials_request_asked", subject, req.ip);
      return view();
    },
  );

  /** Asks the portal for its self-test: a file of each kind, signed with the settings as they are and read back. */
  app.post("/api/content-credentials/self-test", { preHandler: adminsOnly("run the self-test") }, async (req) => {
    const rows =
      await sql`update platform_content_credentials_settings set samples_requested_at = now(), samples_error = null`.catch(
        notYet,
      );
    if (!rows.count) throw bad("save the settings first: the self-test runs with them");
    await auth.audit(req.staff!.id, "content_credentials_self_test_asked", {}, req.ip);
    return view();
  });

  /** One file of the last self-test, to check in a verifier. Made-up content: a colour, a tone, a line of text. */
  app.get<{ Params: { format: string } }>(
    "/api/content-credentials/self-test/:format",
    { preHandler: guard("contentCredentials", "read") },
    async (req, reply) => {
      const ext = Object.hasOwn(SAMPLE_FORMATS, req.params.format) ? SAMPLE_FORMATS[req.params.format]! : null;
      const [file] = ext
        ? await sql<
            { mediaType: string; data: Buffer | null }[]
          >`select media_type, data from platform_content_credentials_samples where format = ${req.params.format}`.catch(
            notYet,
          )
        : [];
      if (!file?.data) throw new AuthError(404, "not_found", "no such test file");
      return reply
        .header("content-type", file.mediaType)
        .header(
          "content-disposition",
          `attachment; filename="content-credentials-self-test-${req.params.format}.${ext}"`,
        )
        .header("x-content-type-options", "nosniff")
        .header("cache-control", "no-store")
        .send(file.data);
    },
  );
}

/** The marking's log, read only, and going back to the server's own settings. */
function registerLog(app: FastifyInstance, ctx: CredentialsContext) {
  const { sql, auth, adminsOnly, view } = ctx;
  /**
   * What the AI media of the last 14 days came with and left with (the portal's ADR 0310): the
   * portal keeps a line per file as it goes through the marking. Summed up per kind, provider and
   * outcome, and the last 50 lines. No person, organisation or file is in them. Read only.
   */
  app.get("/api/content-credentials/log", { preHandler: guard("contentCredentials", "read") }, async () => {
    try {
      const groups = await sql<LogGroup[]>`
        select kind, generator, media_type, came_state, came_signer, came_ai, outcome, count(*)::int as files, max(at) as last, max(reason) as reason
        from content_credentials_log where at > now() - interval '14 days'
        group by kind, generator, media_type, came_state, came_signer, came_ai, outcome order by max(at) desc limit 100`;
      const recent = await sql<LogLine[]>`
        select at, kind, generator, media_type, bytes, came_state, came_signer, came_ai, outcome, reason, mode, key_source
        from content_credentials_log order by id desc limit 50`;
      // The day at a glance: when the portal last signed a file itself, and what it couldn't sign since yesterday.
      const [day] = await sql<{ lastSigned: Date | null; refused: number }[]>`
        select max(at) filter (where outcome = 'ours') as last_signed,
               (count(*) filter (where outcome = 'refused' and at > now() - interval '24 hours'))::int as refused
        from content_credentials_log where at > now() - interval '14 days'`;
      return {
        available: true,
        lastSigned: day?.lastSigned?.toISOString() ?? null,
        refused24h: day?.refused ?? 0,
        groups: groups.map((g) => ({ ...g, last: g.last.toISOString() })),
        recent: recent.map((l) => ({ ...l, at: l.at.toISOString(), bytes: Number(l.bytes) })),
      };
    } catch (err) {
      // The portal not yet at its migration 0362 (or its grant not yet given): nothing to show, not an error.
      if (["42P01", "42501"].includes((err as { code?: string }).code ?? ""))
        return { available: false, lastSigned: null, refused24h: 0, groups: [], recent: [] };
      throw err;
    }
  });

  /** Back to the server's own settings: the row goes, with the access to the key service. */
  app.delete("/api/content-credentials", { preHandler: adminsOnly("remove these settings") }, async (req) => {
    const rows = await sql`delete from platform_content_credentials_settings`.catch(notYet);
    if (rows.count) await auth.audit(req.staff!.id, "content_credentials_removed", {}, req.ip);
    return view();
  });
}

/** The key service's part of the row as it is, before a change. */
interface KeyRow {
  keySource: string;
  okmsEndpoint: string | null;
  okmsId: string | null;
  okmsKeyId: string | null;
  hasClientKey: boolean;
}

/** The key service as a change sets it: the address, the ids, the access certificate and the sealed access key. */
interface OkmsSet {
  endpoint: string;
  okmsId: string;
  keyId: string;
  cert: string;
  key: Buffer | null;
}

/** Sets how the portal signs: checks the addresses and the access, seals the secrets, writes the row and logs it. */
async function putSettings(ctx: CredentialsContext, req: FastifyRequest) {
  const { sql, auth, sealed, view } = ctx;
  const body = PutSettings.parse(req.body);
  const tsaUrl = body.tsaUrl ? await outbound(body.tsaUrl, "time-stamp authority", true) : null;
  const [now] = await sql<KeyRow[]>`
      select key_source, okms_endpoint, okms_id, okms_key_id, okms_client_key is not null as has_client_key from platform_content_credentials_settings`.catch(
    notYet,
  );
  const okms = body.keySource === "okms" ? await okmsOf(body, now, sealed) : null;
  // Another key (or none): the chain that was set belonged to the old one.
  const otherKey =
    !okms ||
    !now ||
    now.keySource !== "okms" ||
    now.okmsEndpoint !== okms.endpoint ||
    now.okmsId !== okms.okmsId ||
    now.okmsKeyId !== okms.keyId;
  const header =
    body.tsaHeader === undefined ? undefined : body.tsaHeader === null || !tsaUrl ? null : sealed(body.tsaHeader);
  await saveSettings(sql, body, { okms, tsaUrl, header, otherKey });
  // What was set, never a secret.
  await auth.audit(
    req.staff!.id,
    "content_credentials_set",
    {
      mode: body.mode,
      keySource: body.keySource,
      ...(okms
        ? {
            endpoint: okms.endpoint,
            okmsId: okms.okmsId,
            keyId: okms.keyId,
            accessKey: okms.key ? "replaced" : "kept",
          }
        : {}),
      tsaUrl,
      tsaHeader: header === undefined ? "kept" : header ? "set" : "none",
      compress: body.compress,
      ingestSigned: body.ingestSigned,
    },
    req.ip,
  );
  return view();
}

/** The key service a change with keySource "okms" sets: its address checked, the access checked and sealed. */
async function okmsOf(
  body: z.infer<typeof PutSettings>,
  now: KeyRow | undefined,
  sealed: (secret: string) => Buffer,
): Promise<OkmsSet> {
  if (!body.okms) throw bad("the key service: its address, its id, the key's id and the access certificate are needed");
  const endpoint = await outbound(body.okms.endpoint, "key service");
  const access = checkAccess(body.okms.clientCert, body.okms.clientKey);
  // Without a new access key the one that is set stays, as long as it is for the same service and key.
  if (!access.key && !(now?.hasClientKey && now.keySource === "okms"))
    throw bad("the access key is needed (PEM): none is set yet");
  return {
    endpoint,
    okmsId: body.okms.okmsId.toLowerCase(),
    keyId: body.okms.keyId.toLowerCase(),
    cert: access.cert,
    key: access.key ? sealed(access.key) : null,
  };
}

/** What a change writes besides the form: the key service, the time-stamp address and header, a new key or not. */
interface SettingsWrite {
  okms: OkmsSet | null;
  tsaUrl: string | null;
  header: Buffer | null | undefined;
  otherKey: boolean;
}

/** Writes the settings' new version; the portal reads it within a minute. */
async function saveSettings(
  sql: Db["core"],
  body: z.infer<typeof PutSettings>,
  { okms, tsaUrl, header, otherKey }: SettingsWrite,
) {
  // Without a new access key the row's own goes into the new version (the table wants one with a key service).
  await sql`
      insert into platform_content_credentials_settings (id, mode, key_source, okms_endpoint, okms_id, okms_key_id, okms_client_cert, okms_client_key, tsa_url, tsa_header, compress, ingest_signed, updated_at)
      values (true, ${body.mode}, ${body.keySource}, ${okms?.endpoint ?? null}, ${okms?.okmsId ?? null}, ${okms?.keyId ?? null}, ${okms?.cert ?? null},
              ${okms ? (okms.key ?? sql`(select okms_client_key from platform_content_credentials_settings)`) : null},
              ${tsaUrl}, ${header ?? null}, ${body.compress}, ${body.ingestSigned}, now())
      on conflict (id) do update set
        mode = excluded.mode, key_source = excluded.key_source, okms_endpoint = excluded.okms_endpoint, okms_id = excluded.okms_id, okms_key_id = excluded.okms_key_id,
        okms_client_cert = excluded.okms_client_cert,
        okms_client_key = excluded.okms_client_key,
        tsa_url = excluded.tsa_url,
        tsa_header = ${header === undefined ? (tsaUrl ? sql`platform_content_credentials_settings.tsa_header` : null) : sql`excluded.tsa_header`},
        compress = excluded.compress,
        ingest_signed = excluded.ingest_signed,
        cert_chain = ${otherKey ? null : sql`platform_content_credentials_settings.cert_chain`},
        cert_is_test = ${otherKey ? false : sql`platform_content_credentials_settings.cert_is_test`},
        csr_requested_at = ${otherKey ? null : sql`platform_content_credentials_settings.csr_requested_at`},
        csr_pem = ${otherKey ? null : sql`platform_content_credentials_settings.csr_pem`},
        updated_at = now(), loaded_for = null, loaded_at = null, load_error = null`.catch(notYet);
}

/** The access certificate's subject and when it runs out; null where it can't be read. */
function accessOf(cert: string) {
  try {
    const c = new X509Certificate(cert);
    return { subject: c.subject.replace(/\n/g, ", "), notAfter: new Date(c.validTo).toISOString() };
  } catch {
    return null;
  }
}

/** The settings as the page shows them, with what the portal made of this version. */
function settingsOf(r: Row, samples: Sample[]) {
  const read = same(r.loadedFor, r.updatedAt);
  const access = r.okmsClientCert ? accessOf(r.okmsClientCert) : null;
  return {
    mode: r.mode,
    keySource: r.keySource,
    okms:
      r.keySource === "okms"
        ? {
            endpoint: r.okmsEndpoint!,
            okmsId: r.okmsId!,
            keyId: r.okmsKeyId!,
            clientCert: r.okmsClientCert!,
            access,
            hasClientKey: r.hasClientKey,
          }
        : null,
    chain: chainOf(r),
    tsaUrl: r.tsaUrl,
    hasTsaHeader: r.hasTsaHeader,
    compress: r.compress,
    ingestSigned: r.ingestSigned,
    updatedAt: r.updatedAt.toISOString(),
    // What the portal made of this version: not yet read, signing, switched off, or why not.
    state: stateOf(r, read),
    loadedAt: r.loadedAt?.toISOString() ?? null,
    loadError: read ? r.loadError : null,
    keyProtection: read ? r.keyProtection : null,
    timeStampsMissed: r.timeStampsMissed,
    statusAt: r.statusAt?.toISOString() ?? null,
    request: r.csrRequestedAt ? requestOf(r, r.csrRequestedAt) : null,
    testChain: { pending: !!r.testChainRequestedAt, error: r.testChainError },
    // The portal's self-test: asked for, made, or why not; the files of the last run stay until the next.
    selfTest: selfTestOf(r, samples),
  };
}

/** The certificate chain that is set, with its signer and when it runs out; null without one. */
function chainOf(r: Row) {
  return r.certChain
    ? {
        pem: r.certChain,
        isTest: r.certIsTest,
        subject: r.certSubject,
        issuer: r.certIssuer,
        notAfter: r.certNotAfter?.toISOString() ?? null,
      }
    : null;
}

/** Whether the portal has read this version (read), and then whether it signs, is switched off, or failed. */
function stateOf(r: Row, read: boolean) {
  return !read ? "pending" : r.mode === "off" ? "off" : r.loadedAt ? "active" : "failed";
}

/** The certificate request asked of the portal at requestedAt, and its answer once there is one. */
function requestOf(r: Row, requestedAt: Date) {
  return {
    subject: r.csrSubject,
    requestedAt: requestedAt.toISOString(),
    // Answered once the portal's answer is newer than the question.
    state: r.csrMadeAt && r.csrMadeAt >= requestedAt ? (r.csrPem ? "ready" : "failed") : "pending",
    pem: r.csrMadeAt && r.csrMadeAt >= requestedAt ? r.csrPem : null,
    error: r.csrMadeAt && r.csrMadeAt >= requestedAt ? r.csrError : null,
  };
}

/** The portal's self-test: never asked for, pending, failed or done, with the files of its last run. */
function selfTestOf(r: Row, samples: Sample[]) {
  const tested = !!r.samplesRequestedAt && !!r.samplesMadeAt && r.samplesMadeAt >= r.samplesRequestedAt;
  return {
    state: !r.samplesRequestedAt ? "never" : !tested ? "pending" : r.samplesError ? "failed" : "done",
    error: tested ? r.samplesError : null,
    files: samples.map((f) => ({ ...f, madeAt: f.madeAt.toISOString() })),
  };
}
