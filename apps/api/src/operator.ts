/**
 * Who runs this Academy (the portal's ADR 0269): the operator's brand and logo, its party in the
 * contracts, the data processing agreement's facts, how the platform is run, and the legal texts it
 * writes itself (the withdrawal information per language). The portal reads them at runtime from
 * platform_operator and platform_legal_texts (its docs/database-consumers.md); nothing here calls
 * the portal. A portal older than its migration 0327 has neither table: the pages say so.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Tx } from "./ai-setup.js";
import { sendLogo } from "./brand.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable();
const url = z
  .string()
  .trim()
  .max(500)
  .regex(/^https?:\/\/\S+$/, "an address starting with https://")
  .or(z.literal(""))
  .transform((v) => v || null)
  .nullable();

const SubProcessor = z.object({
  name: z.string().trim().min(1).max(200),
  service: z.string().trim().min(1).max(300),
  location: z.string().trim().min(1).max(200),
  when: z.string().trim().max(300).default(""),
});
const Recipient = z.object({ name: z.string().trim().min(1).max(200), reason: z.string().trim().min(1).max(300) });
const MEASURES = Array.from({ length: 18 }, (_, i) => String(i + 1));
/** The measures (Annex 2, by the BfDI model's numbers) the operator must describe itself. */
export const REQUIRED_MEASURES = ["3", "4", "8", "11", "12"] as const;

/** The operator's data as the form saves it; every field optional. */
export const Operator = z
  .object({
    operationMode: z.enum(["saas", "single"]),
    productName: z.string().trim().min(1).max(80),
    description: text(300),
    companyName: text(200),
    address: text(500),
    registrationNumber: text(80),
    vatNumber: text(80),
    representative: text(200),
    email: z
      .string()
      .trim()
      .max(200)
      .email()
      .or(z.literal(""))
      .transform((v) => v || null)
      .nullable(),
    phone: text(80),
    /** The single point of contact under the DSA (Art. 11, 12; the portal's ADR 0331); the website falls back to `email`. */
    dsaContactEmail: z
      .string()
      .trim()
      .max(200)
      .email()
      .or(z.literal(""))
      .transform((v) => v || null)
      .nullable(),
    /** Where people's data requests go (the portal's former CONTACT_EMAIL); the portal falls back to `email`. */
    contactEmail: z
      .string()
      .trim()
      .toLowerCase()
      .max(200)
      .email()
      .or(z.literal(""))
      .transform((v) => v || null)
      .nullable(),
    /** Where to report a vulnerability (security.txt, the portal's ADR 0322): an email or an https form; else `email`. */
    securityContact: z
      .string()
      .trim()
      .max(300)
      .refine(
        (v) => v === "" || /^https:\/\/\S+$/.test(v) || z.email().safeParse(v).success,
        "an email or an https address",
      )
      .transform((v) => v || null)
      .nullable(),
    privacyContact: text(300),
    dpo: text(300),
    governingLaw: text(120),
    courts: text(200),
    websiteUrl: url,
    websiteLabel: text(120),
    botInfoUrl: url,
    sourceCodeUrl: url,
    logoAlt: text(200),
    dpaSubProcessors: z.array(SubProcessor).max(60).nullable(),
    dpaOtherRecipients: z.array(Recipient).max(60).nullable(),
    dpaMeasures: z
      .partialRecord(z.enum(MEASURES as [string, ...string[]]), z.string().trim().max(4000))
      .nullable()
      .transform((m) => m && Object.fromEntries(Object.entries(m).filter(([, v]) => v))),
    dpaRevision: z
      .string()
      .trim()
      .regex(/^[0-9a-z-]{1,20}$/, "lower-case letters, digits and dashes")
      .or(z.literal(""))
      .transform((v) => v || null)
      .nullable(),
    // What the current revision changes, for the notice to organisations (the portal's ADR 0377); kept per revision.
    dpaRevisionNote: z
      .string()
      .trim()
      .max(2000)
      .transform((v) => v || null)
      .nullable(),
  })
  .partial()
  .strict();

const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"] as const;
/** A logo upload: its type, the file as base64, and its size in pixels. */
export const Logo = z.object({
  type: z.enum(LOGO_TYPES),
  data: z.string().max(1_500_000),
  width: z.number().int().min(1).max(4000),
  height: z.number().int().min(1).max(4000),
});

type Row = Record<string, unknown> & {
  logoType: string | null;
  logoWidth: number | null;
  logoHeight: number | null;
  hasLogo: boolean;
  updatedAt: Date | null;
};

const COLUMNS: Record<string, string> = {
  operationMode: "operation_mode",
  productName: "product_name",
  description: "description",
  companyName: "company_name",
  address: "address",
  registrationNumber: "registration_number",
  vatNumber: "vat_number",
  representative: "representative",
  email: "email",
  phone: "phone",
  dsaContactEmail: "dsa_contact_email",
  contactEmail: "contact_email",
  securityContact: "security_contact",
  privacyContact: "privacy_contact",
  dpo: "dpo",
  governingLaw: "governing_law",
  courts: "courts",
  websiteUrl: "website_url",
  websiteLabel: "website_label",
  botInfoUrl: "bot_info_url",
  sourceCodeUrl: "source_code_url",
  logoAlt: "logo_alt",
  dpaSubProcessors: "dpa_sub_processors",
  dpaOtherRecipients: "dpa_other_recipients",
  dpaMeasures: "dpa_measures",
  dpaRevision: "dpa_revision",
};
const JSON_FIELDS = new Set(["dpaSubProcessors", "dpaOtherRecipients", "dpaMeasures"]);

/**
 * What the contracts still lack, as the portal marks it "[to be confirmed by the operator]". The
 * sub-processors come from the provider register (Operations → Providers, the portal's ADR 0359) or,
 * without active sub-processors there, from the old list kept in platform_operator.
 */
export function openPoints(o: Record<string, unknown>, registerSubProcessors = 0): string[] {
  const missing: string[] = [];
  for (const k of ["companyName", "address", "governingLaw", "courts", "privacyContact"]) if (!o[k]) missing.push(k);
  const subs = o.dpaSubProcessors as unknown[] | null | undefined;
  if (!registerSubProcessors && (!subs || !subs.length)) missing.push("dpaSubProcessors");
  const measures = (o.dpaMeasures ?? {}) as Record<string, string>;
  for (const m of REQUIRED_MEASURES) if (!measures[m]) missing.push(`dpaMeasures.${m}`);
  return missing;
}

/** A PNG's own size, from its IHDR chunk; other formats bring theirs from the browser. */
function pngSize(b: Buffer): { width: number; height: number } | null {
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.toString("ascii", 12, 16) !== "IHDR") return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}
/** The file is what it says it is (magic bytes); an SVG carries no script, handler or javascript: link. */
function logoProblem(type: (typeof LOGO_TYPES)[number], b: Buffer): string | null {
  switch (type) {
    case "image/png":
      return pngSize(b) ? null : "not a PNG file";
    case "image/jpeg":
      return b[0] === 0xff && b[1] === 0xd8 ? null : "not a JPEG file";
    case "image/webp":
      return b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP" ? null : "not a WebP file";
    case "image/svg+xml": {
      const s = b.toString("utf8");
      if (!/<svg[\s>]/i.test(s)) return "not an SVG file";
      if (
        /<script|<foreignObject|\son[a-z]+\s*=|javascript:|<!ENTITY|xlink:href\s*=\s*["']?(?!#)|<(iframe|object|embed)/i.test(
          s,
        )
      )
        return "the SVG has scripts, event handlers, entities or outside links";
      return null;
    }
  }
}

/** What the routes share: the database, the log, the portal's readiness and the operator's view. */
function operatorContext(db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);

  const ready = async () => {
    const [r] = await sql<
      { ok: boolean }[]
    >`select to_regclass('platform_operator') is not null and to_regclass('platform_legal_texts') is not null as ok`;
    if (!r?.ok)
      throw new AuthError(
        409,
        "portal_without_operator",
        "the portal doesn't keep the operator's data yet (its migration 0327)",
      );
  };

  /** dpa_revision_changes, or null while the portal lacks the column (before its migration 0417). */
  async function revisionNotes(tx: Tx = sql): Promise<Record<string, unknown> | null> {
    const [has] = await tx<{ ok: boolean }[]>`
      select exists (select 1 from information_schema.columns where table_schema in ('public', 'platform') and table_name = 'platform_operator' and column_name = 'dpa_revision_changes') as ok`;
    if (!has?.ok) return null;
    const [r] = await tx<
      { notes: Record<string, unknown> | null }[]
    >`select dpa_revision_changes as notes from platform_operator where id`;
    return r?.notes ?? {};
  }

  async function view() {
    await ready();
    const [r] = await sql<Row[]>`
      select operation_mode, product_name, description, company_name, address, registration_number, vat_number, representative, email, phone, dsa_contact_email, contact_email, security_contact,
        privacy_contact, dpo, governing_law, courts, website_url, website_label, bot_info_url, source_code_url, logo_type, logo_width, logo_height, logo_alt,
        logo is not null as has_logo, dpa_sub_processors, dpa_other_recipients, dpa_measures, dpa_revision, updated_at
      from platform_operator where id`;
    const notes = await revisionNotes();
    const operator = {
      ...(r
        ? Object.fromEntries(Object.keys(COLUMNS).map((k) => [k, r[k] ?? null]))
        : {
            ...Object.fromEntries(Object.keys(COLUMNS).map((k) => [k, null])),
            operationMode: "single",
            productName: "Academy",
          }),
      dpaRevisionNote:
        notes && r?.dpaRevision
          ? typeof notes[r.dpaRevision as string] === "string"
            ? notes[r.dpaRevision as string]
            : null
          : null,
    };
    // The provider register's active sub-processors (Annex 3 reads them first); none while the portal lacks the table.
    const [has] = await sql<{ ok: boolean }[]>`select to_regclass('platform_providers') is not null as ok`;
    const [reg] = has?.ok
      ? await sql<{ n: number }[]>`select count(*)::int as n from platform_providers where active and dpa_sub_processor`
      : [{ n: 0 }];
    const logo = r?.hasLogo
      ? { type: r.logoType, width: r.logoWidth, height: r.logoHeight, updatedAt: r.updatedAt?.toISOString() ?? null }
      : null;
    return {
      operator,
      logo,
      openPoints: openPoints(operator, reg?.n ?? 0),
      registerSubProcessors: reg?.n ?? 0,
      requiredMeasures: REQUIRED_MEASURES,
      updatedAt: r?.updatedAt?.toISOString() ?? null,
    };
  }

  return { sql, auth, ready, revisionNotes, view };
}

type OperatorContext = ReturnType<typeof operatorContext>;

/** Reading and saving the operator's data. */
function registerOperatorData(app: FastifyInstance, ctx: OperatorContext) {
  const { sql, auth, ready, revisionNotes, view } = ctx;
  app.get("/api/operator", { preHandler: guard("operator", "read") }, view);

  app.put("/api/operator", { preHandler: guard("operator", "write") }, async (req) => {
    await ready();
    const { dpaRevisionNote: note, ...changes } = Operator.parse(req.body);
    const keys = Object.keys(changes) as (keyof typeof changes)[];
    if (!keys.length && note === undefined) return view();
    const value = (k: keyof typeof changes) => {
      const v = changes[k];
      return JSON_FIELDS.has(k) ? (v === null ? null : sql.json(v as never)) : v;
    };
    await sql.begin(async (tx) => {
      await tx`insert into platform_operator (id) values (true) on conflict (id) do nothing`;
      for (const k of keys) {
        await tx`update platform_operator set ${tx(COLUMNS[k]!)} = ${value(k) as never}, updated_by = null, updated_at = now() where id`;
      }
      if (note !== undefined) {
        // The note belongs to the revision as it is after this save; older revisions keep theirs.
        const [row] = await tx<{ rev: string | null }[]>`select dpa_revision as rev from platform_operator where id`;
        if (!row?.rev) {
          if (note)
            throw new AuthError(
              400,
              "note_without_revision",
              "a note on what changes needs a revision of the agreement",
            );
        } else {
          if ((await revisionNotes(tx)) === null) {
            throw new AuthError(
              409,
              "portal_without_revision_notes",
              "the portal doesn't keep notes on revisions yet (its migration 0417)",
            );
          }
          await tx`update platform_operator
            set dpa_revision_changes = ${
              note
                ? tx`coalesce(dpa_revision_changes, '{}'::jsonb) || jsonb_build_object(${row.rev}::text, ${note}::text)`
                : tx`dpa_revision_changes - ${row.rev}::text`
            },
              updated_by = null, updated_at = now()
            where id`;
        }
      }
    });
    await auth.audit(
      req.staff!.id,
      "operator_saved",
      { changed: note === undefined ? keys : [...keys, "dpaRevisionNote"] },
      req.ip,
    );
    return view();
  });
}

/** Saving, removing and showing the operator's logo. */
function registerOperatorLogo(app: FastifyInstance, ctx: OperatorContext) {
  const { sql, auth, ready, view } = ctx;
  app.put("/api/operator/logo", { preHandler: guard("operator", "write"), bodyLimit: 1_600_000 }, async (req) => {
    await ready();
    const body = Logo.parse(req.body);
    const bytes = Buffer.from(body.data, "base64");
    if (!bytes.length || bytes.length > 1_048_576)
      throw new AuthError(400, "logo_size", "the logo must be at most 1 MB");
    const problem = logoProblem(body.type, bytes);
    if (problem) throw new AuthError(400, "logo_invalid", problem);
    const own = body.type === "image/png" ? pngSize(bytes) : null;
    const size = own && own.width <= 4000 && own.height <= 4000 ? own : { width: body.width, height: body.height };
    await sql`insert into platform_operator (id, logo, logo_type, logo_width, logo_height, updated_by, updated_at)
      values (true, ${bytes}, ${body.type}, ${size.width}, ${size.height}, null, now())
      on conflict (id) do update set logo = excluded.logo, logo_type = excluded.logo_type, logo_width = excluded.logo_width,
        logo_height = excluded.logo_height, updated_by = null, updated_at = now()`;
    await auth.audit(req.staff!.id, "operator_logo_saved", { type: body.type, bytes: bytes.length, ...size }, req.ip);
    return view();
  });

  app.delete("/api/operator/logo", { preHandler: guard("operator", "write") }, async (req) => {
    await ready();
    await sql`update platform_operator set logo = null, logo_type = null, logo_width = null, logo_height = null, updated_by = null, updated_at = now() where id`;
    await auth.audit(req.staff!.id, "operator_logo_removed", {}, req.ip);
    return view();
  });

  // The logo as stored, for the page's preview (the portal serves it at /v1/public/operator/logo).
  app.get("/api/operator/logo", { preHandler: guard("operator", "read") }, async (_req, reply) => {
    await ready();
    return sendLogo(sql, reply);
  });
}

/** The console's routes for who runs this Academy: its data and its logo. */
export function operatorRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = operatorContext(db, config);
  registerOperatorData(app, ctx);
  registerOperatorLogo(app, ctx);
}
