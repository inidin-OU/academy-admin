import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";

/*
 * Approval of the platform's live providers (the portal's ADR 0311). In a live
 * mode the browser connects straight to the provider; the portal offers a mode on the platform's AI
 * (its own learners, Pro, platform sessions) only while the platform has an entry here: the legal
 * basis, the data processing agreement, the transfer basis for a third country and the data flows.
 * The entries are the console's table `platform.live_provider_approvals` (the portal reads it; its own
 * entries for an organisation stay in the portal's table); the console writes it directly and never calls the portal. Organisations record their own in the portal.
 * The AI area's writers (admin, operations) record, change and remove; its readers (auditor) read.
 * Every change goes to the console's log with what was recorded.
 */

/** The live modes on the platform's AI, as the portal's contracts (live-providers.ts) pair them. LiveAvatar runs only with an organisation's key. */
export const PLATFORM_PAIRS = [
  { provider: "openai", mode: "live_conversation" },
  { provider: "mistral", mode: "live_transcription" },
] as const;
type Provider = (typeof PLATFORM_PAIRS)[number]["provider"];
type Mode = (typeof PLATFORM_PAIRS)[number]["mode"];
export const transferBases = ["eu_only", "adequacy", "scc", "other"] as const;

export const PairParams = z
  .object({ provider: z.enum(["openai", "mistral"]), mode: z.enum(["live_conversation", "live_transcription"]) })
  .refine((p) => PLATFORM_PAIRS.some((x) => x.provider === p.provider && x.mode === p.mode), {
    message: "this provider does not serve this live mode",
  });

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
/** As the portal's SaveLiveApprovalRequest. */
export const SaveLiveApproval = z
  .object({
    legalBasis: text(3, 2000),
    dpaReference: text(3, 1000),
    transferBasis: z.enum(transferBases),
    transferDetails: text(3, 2000),
    dataFlows: text(3, 4000),
    reviewOn: z.iso.date().nullable().optional(),
  })
  .strict();

interface Row {
  provider: Provider;
  mode: Mode;
  legalBasis: string;
  dpaReference: string;
  transferBasis: (typeof transferBases)[number];
  transferDetails: string;
  dataFlows: string;
  reviewOn: string | null;
  recordedBy: string | null;
  recordedAt: Date;
  updatedBy: string | null;
  updatedAt: Date;
}

export function liveProviderRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);

  /** The team members' names: the console's own schema, asked with its own role. */
  const names = async (ids: (string | null)[]): Promise<Map<string, string>> => {
    const wanted = [...new Set(ids.filter((x): x is string => !!x))];
    if (!wanted.length) return new Map();
    const rows = await db.admin<
      { id: string; name: string }[]
    >`select id, name from admin.staff where id = any(${wanted}::uuid[])`;
    return new Map(rows.map((r) => [r.id, r.name]));
  };

  const view = async () => {
    const rows = await sql<Row[]>`
      select provider, mode, legal_basis, dpa_reference, transfer_basis, transfer_details, data_flows, to_char(review_on, 'YYYY-MM-DD') as review_on,
        recorded_by, recorded_at, updated_by, updated_at
      from platform.live_provider_approvals where tenant_id is null`;
    const who = await names(rows.flatMap((r) => [r.recordedBy, r.updatedBy]));
    return {
      pairs: PLATFORM_PAIRS.map(({ provider, mode }) => {
        const r = rows.find((x) => x.provider === provider && x.mode === mode);
        return {
          provider,
          mode,
          approval: r
            ? {
                legalBasis: r.legalBasis,
                dpaReference: r.dpaReference,
                transferBasis: r.transferBasis,
                transferDetails: r.transferDetails,
                dataFlows: r.dataFlows,
                reviewOn: r.reviewOn,
                recordedBy: r.recordedBy ? (who.get(r.recordedBy) ?? null) : null,
                recordedAt: r.recordedAt.toISOString(),
                updatedBy: r.updatedBy ? (who.get(r.updatedBy) ?? null) : null,
                updatedAt: r.updatedAt.toISOString(),
              }
            : null,
        };
      }),
    };
  };

  app.get("/api/live-providers", { preHandler: guard("liveProviders", "read") }, view);

  /** Records or changes the platform's entry for one provider and mode: the mode opens on the platform's AI at once. */
  app.put("/api/live-providers/:provider/:mode", { preHandler: guard("liveProviders", "write") }, async (req) => {
    const { provider, mode } = PairParams.parse(req.params);
    const body = SaveLiveApproval.parse(req.body);
    const by = req.staff!.id;
    const [saved] = await sql<{ created: boolean }[]>`
      insert into platform.live_provider_approvals (tenant_id, provider, mode, legal_basis, dpa_reference, transfer_basis, transfer_details, data_flows, review_on, recorded_by, updated_by)
      values (null, ${provider}, ${mode}, ${body.legalBasis}, ${body.dpaReference}, ${body.transferBasis}, ${body.transferDetails}, ${body.dataFlows},
        ${body.reviewOn ?? null}, ${by}, ${by})
      on conflict (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), provider, mode) do update set
        legal_basis = excluded.legal_basis, dpa_reference = excluded.dpa_reference, transfer_basis = excluded.transfer_basis,
        transfer_details = excluded.transfer_details, data_flows = excluded.data_flows, review_on = excluded.review_on,
        updated_by = excluded.updated_by, updated_at = now()
      returning (xmax = 0) as created`;
    // What was recorded, as it was: the log is the history of the entry.
    await auth.audit(
      by,
      saved!.created ? "live_provider_recorded" : "live_provider_changed",
      { provider, mode, ...body, reviewOn: body.reviewOn ?? null },
      req.ip,
    );
    return view();
  });

  /** Removes the platform's entry: the mode closes on the platform's AI at once. */
  app.delete("/api/live-providers/:provider/:mode", { preHandler: guard("liveProviders", "write") }, async (req) => {
    const { provider, mode } = PairParams.parse(req.params);
    const gone =
      await sql`delete from platform.live_provider_approvals where tenant_id is null and provider = ${provider} and mode = ${mode}`;
    if (!gone.count) throw new AuthError(404, "not_found", "no entry for this provider and mode");
    await auth.audit(req.staff!.id, "live_provider_removed", { provider, mode }, req.ip);
    return view();
  });
}
