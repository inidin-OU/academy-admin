/**
 * What an event's job links to (ADR 0053): a course factory job (`factory.<kind>`, a row of the portal's `kit_jobs`)
 * to its course, or to its organisation where the course is an organisation's (the console shows only the platform's
 * own courses); a platform job (`platform.<kind>`) to its page under Logs → Platform jobs. Read through the core role,
 * which reads both tables. A job's request id (the portal's migration 0611) is read from the row as a whole, so a
 * portal before that migration answers without it.
 */
import type { Sql } from "./db.js";
import { missingTableIgnored } from "./ignored.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One job as an event names it, with where it is shown. */
export interface JobTarget {
  id: string;
  /** factory: a course factory job; platform: a platform job; null: neither (an event's handling, or gone). */
  kind: "factory" | "platform" | null;
  /** The job's own kind (`write`, `plan`, `sign_out` …). */
  jobKind: string | null;
  status: string | null;
  /** A factory job's course, where it is the platform's own (its page in the console). */
  topicId: string | null;
  /** A factory job's organisation, where the course is an organisation's. */
  tenantId: string | null;
  /** The request that started a factory job (its X-Request-Id). */
  requestId: string | null;
}

const none = (id: string): JobTarget => ({
  id,
  kind: null,
  jobKind: null,
  status: null,
  topicId: null,
  tenantId: null,
  requestId: null,
});

/** One job by its id: a factory job, a platform job, or neither. */
export async function jobOf(core: Sql, id: string): Promise<JobTarget> {
  if (!UUID.test(id)) return none(id);
  const [factory] = await core<
    { jobKind: string; status: string; topicId: string; tenantId: string | null; requestId: string | null }[]
  >`
    select j.kind as job_kind, j.status, j.topic_id, t.tenant_id, to_jsonb(j) ->> 'request_id' as request_id
    from kit_jobs j join kit_topics t on t.id = j.topic_id where j.id = ${id}`.catch(
    missingTableIgnored("ops-events.job-factory", "a console without the portal's factory finds no factory job", []),
  );
  if (factory)
    return {
      ...none(id),
      kind: "factory",
      jobKind: factory.jobKind,
      status: factory.status,
      topicId: factory.tenantId ? null : factory.topicId,
      tenantId: factory.tenantId,
      requestId: factory.requestId,
    };
  const [platform] = await core<{ kind: string; status: string }[]>`
    select kind, status from platform_jobs where id = ${id}`.catch(
    missingTableIgnored("ops-events.job-platform", "a console without the portal's platform jobs finds none", []),
  );
  return platform ? { ...none(id), kind: "platform", jobKind: platform.kind, status: platform.status } : none(id);
}

/** Where the factory jobs among an event's samples are shown: the platform's course, or the organisation. */
export async function factoryTargets(
  core: Sql,
  jobs: readonly { kind: string; id: string }[],
): Promise<Record<string, { topicId: string | null; tenantId: string | null }>> {
  const ids = [...new Set(jobs.filter((j) => j.kind.startsWith("factory.") && UUID.test(j.id)).map((j) => j.id))];
  if (!ids.length) return {};
  const rows = await core<{ id: string; topicId: string; tenantId: string | null }[]>`
    select j.id, j.topic_id, t.tenant_id from kit_jobs j join kit_topics t on t.id = j.topic_id
    where j.id = any(${ids}::uuid[])`.catch(
    missingTableIgnored("ops-events.job-targets", "a console without the portal's factory links no course", []),
  );
  return Object.fromEntries(rows.map((r) => [r.id, { topicId: r.tenantId ? null : r.topicId, tenantId: r.tenantId }]));
}
