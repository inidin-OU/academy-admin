/**
 * Operations → Protection mode (the portal's ADR 0482): organisations whose documents are always
 * sensitive (clinics, practices, law firms, tax advisers) ask for the protection mode of their
 * knowledge sources with a declaration in four parts. The operator reads it here and approves or
 * declines it, with a note the organisation sees. Approving sets tenants.knowledge_protection on:
 * the portal then reads their documents only through the organisation's own review model, and what
 * is derived from case files waits for a person there. Switching it off again is a decision too.
 * The legal basis stays the organisation's; the console checks the declaration for plausibility,
 * it doesn't audit the organisation.
 *
 * How it is checked (the owner's process of 01.12.2026): two things the console checks itself (the
 * organisation accepted the data processing agreement from the version that names the protection mode's
 * duties, and a review model is ready), and a checklist per part of the declaration that a person ticks.
 * Approving needs both prerequisites and every tick; declining needs a note the organisation can act on.
 * The ticks go into the organisation's log with the decision.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { orgAudit } from "./org-audit.js";
import { addDays, localDay } from "./time/calendar.js";
import { now } from "./time/clock.js";
import { zoneOf } from "./time/zones.js";

/** The first version of the data processing agreement with the duties of the protection mode (the portal's ADR 0486). */
export const DPA_MINIMUM = "2026-12-1";

/** The checklist, per part of the declaration, in the order the page shows it. */
export const CHECKS = {
  responsibility: ["contact"],
  purposeBasis: ["purpose", "special", "dpia", "secrecy"],
  contractFlow: ["location", "deletion"],
  readiness: ["approvers", "tested"],
} as const;
/** Every check of the declaration, by id. */
export const CHECK_IDS: string[] = Object.values(CHECKS).flat();

/** "2026-12-1.2" (a revision of the operator's facts) stands on "2026-12-1". */
export const dpaCovers = (version: string | null) =>
  version !== null && (version.split(".")[0] ?? "").localeCompare(DPA_MINIMUM, "en", { numeric: true }) >= 0;

/**
 * Which review model serves: while the organisation has the hosted one switched on, it alone (no fallback, as
 * in the portal); otherwise its own.
 */
export function reviewReady(own: string | null, hosted: string | null): { kind: "own" | "hosted" | null; ok: boolean } {
  if (hosted !== null) return { kind: "hosted", ok: hosted === "ok" };
  if (own !== null) return { kind: "own", ok: own === "ok" };
  return { kind: null, ok: false };
}

const Id = z.object({ id: z.uuid() });
const Filter = z.object({ show: z.enum(["open", "decided", "all"]).default("open") });
const Decide = z.object({
  decision: z.enum(["approved", "declined"]),
  note: z.string().trim().max(1000).default(""),
  checks: z.array(z.string()).max(20).default([]),
});
/** A decline the organisation can act on: what is missing, in a sentence. */
const DECLINE_NOTE_MIN = 20;
const SwitchOff = z.object({ note: z.string().trim().min(3).max(1000) });

interface Row {
  id: string;
  tenantId: string;
  organisation: string;
  state: string;
  responsibility: string;
  purposeBasis: string;
  contractFlow: string;
  readiness: string;
  requestedAt: Date;
  decision: "approved" | "declined" | null;
  decidedBy: string | null;
  decidedAt: Date | null;
  note: string | null;
  dpaVersion: string | null;
  ownReview: string | null;
  hostedReview: string | null;
}

const prerequisites = (r: Pick<Row, "dpaVersion" | "ownReview" | "hostedReview">) => ({
  dpa: { version: r.dpaVersion, ok: dpaCovers(r.dpaVersion), minimum: DPA_MINIMUM },
  review: reviewReady(r.ownReview, r.hostedReview),
});

/** The portal before its migration 0512: no protection mode yet. */
const missing = (err: unknown) => ["42P01", "42703"].includes((err as { code?: string }).code ?? "");

/** The team member the guard let through. */
function signedIn<T>(staff: T | null | undefined): T {
  if (!staff) throw new AuthError(401, "not_signed_in", "sign in first");
  return staff;
}

/**
 * Working days (Monday to Friday) since a request, without the day it came: the platform's process of 01.12.2026
 * (decided within 10 working days, flagged after 7), so its days are the platform's (stage 1, ADR 0021 addendum Z7),
 * the same for every viewer.
 */
export function workingDaysSince(requested: Date, at: Date, zone: string = zoneOf("operation")): number {
  const end = localDay(zone, at);
  let day = localDay(zone, requested);
  let n = 0;
  while (day < end) {
    day = addDays(day, 1);
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6) n++;
  }
  return n;
}

/** The routes of the protection mode's requests and decisions. */
export function knowledgeProtectionRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("knowledgeProtection", "read") };
  const write = { preHandler: guard("knowledgeProtection", "write") };

  app.get("/api/knowledge-protection", read, async (req) => {
    const { show } = Filter.parse(req.query);
    try {
      const rows = await sql<Row[]>`
        select r.id, r.tenant_id, t.name as organisation, t.knowledge_protection as state, r.responsibility, r.purpose_basis,
          r.contract_flow, r.readiness, r.requested_at, r.decision, r.decided_by, r.decided_at, r.note,
          (select c.version from organisation_contracts c where c.tenant_id = r.tenant_id and c.kind = 'dpa'
            order by c.accepted_at desc limit 1) as dpa_version,
          (select k.state from knowledge_review_connections k where k.tenant_id = r.tenant_id) as own_review,
          (select m.state from knowledge_review_managed m where m.tenant_id = r.tenant_id and m.org_enabled) as hosted_review
        from knowledge_protection_requests r join tenants t on t.id = r.tenant_id
        where ${show === "open" ? sql`r.decision is null` : show === "decided" ? sql`r.decision is not null` : sql`true`}
        order by r.requested_at desc limit 300
      `;
      return {
        available: true,
        checks: CHECKS,
        requests: rows.map(({ dpaVersion, ownReview, hostedReview, ...r }) => ({
          ...r,
          requestedAt: r.requestedAt.toISOString(),
          workingDays: workingDaysSince(r.requestedAt, now()),
          decidedAt: r.decidedAt?.toISOString() ?? null,
          prerequisites: prerequisites({ dpaVersion, ownReview, hostedReview }),
        })),
      };
    } catch (err) {
      if (missing(err)) return { available: false, requests: [] };
      throw err;
    }
  });

  app.put<{ Params: { id: string } }>("/api/knowledge-protection/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    const { decision, note, checks } = Decide.parse(req.body);
    const staff = signedIn(req.staff);
    const ticked = CHECK_IDS.filter((c) => checks.includes(c));
    if (decision === "approved" && ticked.length !== CHECK_IDS.length)
      throw new AuthError(400, "checks_missing", "approving needs every point of the checklist");
    if (decision === "declined" && note.length < DECLINE_NOTE_MIN)
      throw new AuthError(400, "note_required", "say in the note what is missing");
    const tenantId = await sql.begin(async (tx) => {
      /*
       * The organisation's row first, then the request's (the portal's ADR 0315, lock order): its erasure locks the
       * row and then deletes the request in its cascade, so the other way round both would wait for each other.
       * Its keys stay free for references, as the update below changes none of them. Gone meanwhile: so is the request.
       */
      await tx`
        select t.id from tenants t join knowledge_protection_requests r on r.tenant_id = t.id where r.id = ${id}
        for no key update of t
      `;
      const [r] = await tx<{ tenantId: string; decision: string | null }[]>`
        select tenant_id, decision from knowledge_protection_requests where id = ${id} for update
      `;
      if (!r) throw new AuthError(404, "not_found", "no such request");
      if (r.decision) throw new AuthError(409, "decided", "the request is decided already");
      const [now] = await tx<{ dpaVersion: string | null; ownReview: string | null; hostedReview: string | null }[]>`
        select
          (select c.version from organisation_contracts c where c.tenant_id = ${r.tenantId} and c.kind = 'dpa'
            order by c.accepted_at desc limit 1) as dpa_version,
          (select k.state from knowledge_review_connections k where k.tenant_id = ${r.tenantId}) as own_review,
          (select m.state from knowledge_review_managed m where m.tenant_id = ${r.tenantId} and m.org_enabled) as hosted_review
      `;
      const pre = prerequisites(now ?? { dpaVersion: null, ownReview: null, hostedReview: null });
      if (decision === "approved" && !(pre.dpa.ok && pre.review.ok))
        throw new AuthError(
          409,
          "prerequisites_missing",
          "the data processing agreement or a ready review model is missing",
        );
      await tx`
        update knowledge_protection_requests set decision = ${decision}, decided_by = ${staff.email}, decided_at = now(),
          note = ${note || null}
        where id = ${id}
      `;
      await tx`
        update tenants set knowledge_protection = ${decision === "approved" ? "on" : "declined"} where id = ${r.tenantId}
      `;
      return r.tenantId;
    });
    await orgAudit(sql, { tenantId, staff }, `knowledge_protection_${decision}`, `tenant:${tenantId}`, {
      request: id,
      checks: ticked,
    });
    await auth.audit(staff.id, "knowledge_protection_decided", { id, decision }, req.ip);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/knowledge-protection/organisations/:id/off", write, async (req) => {
    const { id } = Id.parse(req.params);
    const { note } = SwitchOff.parse(req.body);
    const staff = signedIn(req.staff);
    const rows = await sql`
      update tenants set knowledge_protection = 'off' where id = ${id} and knowledge_protection = 'on' returning id
    `;
    if (!rows.length) throw new AuthError(409, "not_on", "the protection mode isn't on for this organisation");
    await orgAudit(sql, { tenantId: id, staff }, "knowledge_protection_off", `tenant:${id}`, { note });
    await auth.audit(staff.id, "knowledge_protection_off", { id }, req.ip);
    return { ok: true };
  });
}
