/**
 * A person's data protection view (the portal's ADR 0293, 0297): the restriction with the platform's and
 * each organisation's decisions, the objection to profiling, the consents, the notices and the events. The
 * purposes, bases and consent kinds are the portal's (its contracts' person-rights.ts).
 */
import type { Sql } from "../db.js";

/** As the portal's contracts (person-rights.ts): purposes, grounds, bases, consents, the notice period. */
export const RESTRICTION_PURPOSES = ["ai", "evaluation", "reminders", "coursework", "communications"] as const;
/** The bases an exception to a restriction rests on (Art. 18(2)). */
export const EXCEPTION_BASES = ["consent", "legal_claims", "protection_of_others", "public_interest"] as const;
/** The consents a person gives or withdraws, as the portal knows them. */
export const CONSENT_KINDS = [
  "keep_recordings",
  "photo_public",
  "trainer_listing",
  "organisation_offers",
  "course_recommendations",
] as const;
/** The portal's LIFT_NOTICE_DAYS: a lifting counts this many days after the person was told. */
export const LIFT_NOTICE_DAYS = 7;

const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

/** An account as the privacy routes read it, with its organisation's name. */
export interface AccountRow {
  id: string;
  email: string;
  name: string;
  tenantId: string | null;
  organisation: string | null;
}

/** A person's memberships of organisations, as the view lists them. */
interface MembershipRow {
  userId: string;
  tenantId: string;
  organisation: string;
  erased: boolean;
}

/** A person's row of person_rights: the restriction, its ground and purposes, the objection to profiling. */
interface RightsRow {
  restrictedAt: Date | null;
  restrictionGround: string | null;
  restrictionPurposes: string[] | null;
  profilingObjectedAt: Date | null;
}

/** Whether the person has a restriction in place (a row with its start). */
const restricted = (r: RightsRow | undefined): r is RightsRow & { restrictedAt: Date } => !!r?.restrictedAt;

/** A person's data protection view: what they restricted and objected to, their consents, whom we told. */
export async function rightsView(sql: Sql, a: AccountRow) {
  const memberships = await sql<MembershipRow[]>`
    select u.id as user_id, u.tenant_id, t.name as organisation, u.erased_at is not null as erased
    from users u join tenants t on t.id = u.tenant_id where u.account_id = ${a.id} order by t.name`;
  const [r] = await sql<RightsRow[]>`
    select restricted_at, restriction_ground, restriction_purposes, profiling_objected_at from person_rights where account_id = ${a.id}`;
  const platform = a.tenantId === null;

  let restriction = null;
  if (restricted(r)) restriction = await restrictionView(sql, a, r, memberships);

  const { consents, notices, events } = await historyOf(sql, a);

  return {
    account: {
      id: a.id,
      email: a.email,
      name: a.name,
      platform,
      organisation: a.tenantId ? { id: a.tenantId, name: a.organisation ?? "" } : null,
      memberships: memberships.map((m) => ({
        userId: m.userId,
        organisation: { id: m.tenantId, name: m.organisation },
        erased: m.erased,
      })),
    },
    restriction,
    profilingObjectedAt: iso(r?.profilingObjectedAt),
    consents: consents.map((c) => ({
      id: c.id,
      kind: c.kind,
      version: c.textVersion,
      givenAt: c.givenAt.toISOString(),
      givenVia: c.givenVia,
      withdrawnAt: iso(c.withdrawnAt),
      withdrawnVia: c.withdrawnVia,
      organisation: c.organisation,
    })),
    notices: notices.map((n) => ({
      change: n.change,
      fields: n.fields,
      at: n.createdAt.toISOString(),
      organisation: n.organisation,
      ticket: n.ticket ? Number(n.ticket) : null,
    })),
    events: events.map((e) => ({
      kind: e.kind,
      ground: e.ground,
      purposes: e.purposes,
      organisation: e.organisation,
      byPlatform: e.byPlatform,
      at: e.createdAt.toISOString(),
    })),
    // Whether the platform decides here (a platform account): the console's controls are for these only.
    platformDecides: platform,
    noticeDays: LIFT_NOTICE_DAYS,
  };
}

/**
 * The current restriction with its decisions: the platform's own (for a platform account) and each
 * organisation's where it processes.
 */
async function restrictionView(
  sql: Sql,
  a: AccountRow,
  r: RightsRow & { restrictedAt: Date },
  memberships: MembershipRow[],
) {
  const platform = a.tenantId === null;
  // The decisions on the current restriction (compared in SQL, at the database's precision).
  const since = sql`(select restricted_at from person_rights where account_id = ${a.id})`;
  const exceptions = await sql<
    {
      id: string;
      tenantId: string | null;
      organisation: string | null;
      purpose: string;
      basis: string;
      reason: string;
      createdAt: Date;
      decidedByOperator: string | null;
    }[]
  >`
      select e.id, e.tenant_id, t.name as organisation, e.purpose, e.basis, e.reason, e.created_at, e.decided_by_operator
      from person_restriction_exceptions e left join tenants t on t.id = e.tenant_id
      where e.account_id = ${a.id} and e.restriction_since = ${since} and e.ended_at is null order by e.created_at`;
  const lifts = await sql<
    {
      id: string;
      tenantId: string | null;
      organisation: string | null;
      reason: string;
      announcedAt: Date;
      effectiveAt: Date;
      decidedByOperator: string | null;
    }[]
  >`
      select l.id, l.tenant_id, t.name as organisation, l.reason, l.announced_at, l.effective_at, l.decided_by_operator
      from person_restriction_lifts l left join tenants t on t.id = l.tenant_id
      where l.account_id = ${a.id} and l.restriction_since = ${since} and l.cancelled_at is null order by l.announced_at`;
  const [p] = platform ? await sql<{ p: string[] }[]>`select restriction_purposes_in(${a.id}, null) as p` : [];
  const exceptionView = (e: (typeof exceptions)[number]) => ({
    id: e.id,
    purpose: e.purpose,
    basis: e.basis,
    reason: e.reason,
    since: e.createdAt.toISOString(),
    byOperator: e.decidedByOperator,
  });
  const liftView = (l: (typeof lifts)[number]) => ({
    id: l.id,
    reason: l.reason,
    announcedAt: l.announcedAt.toISOString(),
    effectiveAt: l.effectiveAt.toISOString(),
    effective: l.effectiveAt.getTime() <= Date.now(),
    byOperator: l.decidedByOperator,
  });
  const orgs = new Map<
    string,
    { organisation: string; exceptions: ReturnType<typeof exceptionView>[]; lift: ReturnType<typeof liftView> | null }
  >();
  for (const m of memberships)
    if (!orgs.has(m.tenantId)) orgs.set(m.tenantId, { organisation: m.organisation, exceptions: [], lift: null });
  for (const e of exceptions) if (e.tenantId) orgs.get(e.tenantId)?.exceptions.push(exceptionView(e));
  for (const l of lifts)
    if (l.tenantId) {
      const o = orgs.get(l.tenantId);
      if (o) o.lift = liftView(l);
    }
  return {
    since: r.restrictedAt.toISOString(),
    ground: r.restrictionGround,
    purposes: RESTRICTION_PURPOSES.filter((x) => r.restrictionPurposes?.includes(x)),
    // The platform's own decisions, for a platform account: the purposes still restricted where it processes.
    platform: platform
      ? {
          inEffect: RESTRICTION_PURPOSES.filter((x) => p?.p.includes(x)),
          exceptions: exceptions.filter((e) => e.tenantId === null).map(exceptionView),
          lift: lifts.filter((l) => l.tenantId === null).map(liftView)[0] ?? null,
        }
      : null,
    // Each organisation's decisions where it processes: its administrators', shown here only.
    organisations: [...orgs.values()],
  };
}

/** The person's consents, the recipients told and the events of their rights, newest first. */
async function historyOf(sql: Sql, a: AccountRow) {
  const consents = await sql<
    {
      id: string;
      kind: string;
      textVersion: string;
      givenAt: Date;
      givenVia: string;
      withdrawnAt: Date | null;
      withdrawnVia: string | null;
      organisation: string;
    }[]
  >`
    select c.id, c.kind, c.text_version, c.given_at, c.given_via, c.withdrawn_at, c.withdrawn_via, t.name as organisation
    from person_consents c join users u on u.id = c.user_id join tenants t on t.id = c.tenant_id
    where u.account_id = ${a.id} order by c.given_at desc limit 100`;
  const notices = await sql<
    { change: string; fields: string[]; createdAt: Date; organisation: string | null; ticket: string | null }[]
  >`
    select n.change, n.fields, n.created_at, t.name as organisation, st.number::text as ticket
    from person_rights_notices n left join tenants t on t.id = n.tenant_id left join support_tickets st on st.id = n.ticket_id
    where n.account_id = ${a.id} order by n.created_at desc limit 50`;
  const events = await sql<
    {
      kind: string;
      ground: string | null;
      purposes: string[] | null;
      organisation: string | null;
      byPlatform: boolean;
      createdAt: Date;
    }[]
  >`
    select e.kind, e.ground, e.purposes, t.name as organisation, e.by_platform, e.created_at
    from person_rights_events e left join tenants t on t.id = e.tenant_id where e.account_id = ${a.id} order by e.created_at desc limit 30`;
  return { consents, notices, events };
}
