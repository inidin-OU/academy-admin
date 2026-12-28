/**
 * Logs → Errors and events (the API's ops-events.ts, ADR 0049; alerts and links ADR 0053): the answers' types, the
 * list's query and the states.
 */

/** A kind's state: new until someone looks, known while it is worked on, resolved once fixed. */
export type EventState = "new" | "known" | "resolved";

/** The states in the order the page offers them. */
export const EVENT_STATES: readonly EventState[] = ["new", "known", "resolved"];

/** The levels a kind can have. */
export const EVENT_LEVELS = ["warn", "error", "fatal"] as const;

/** The periods the list offers, in days. */
export const EVENT_DAYS = [1, 7, 30, 90] as const;

/** A kind of error in the list. */
export interface EventKind {
  fingerprint: string;
  component: string;
  level: string;
  code: string | null;
  frame: string | null;
  msg: string | null;
  host: string | null;
  count: number;
  firstSeen: string;
  lastSeen: string;
  state: EventState;
  tenants: number;
}

/** One page of the list, with the components and servers of the period to choose from. */
export interface EventPage {
  days: number;
  kinds: EventKind[];
  components: string[];
  hosts: string[];
  next: string | null;
}

/** One occurrence as a sample keeps it. */
export interface EventSample {
  at: string;
  level: string;
  count: number;
  msg: string | null;
  stack: string | null;
  host: string | null;
  requestId: string | null;
  job: { kind: string; id: string } | null;
  tenant: string | null;
}

/** An alert the alarm raised: a kind never seen before, or a spike far above the kind's baseline. */
export interface AlertView {
  id: string;
  fingerprint: string;
  reason: "new" | "spike";
  windowFrom: string;
  windowTo: string;
  count: number;
  baseline: number | null;
  level: string;
  component: string;
  code: string | null;
  msg: string | null;
  ticketId: string | null;
  createdAt: string;
}

/** The alarm's settings, as the team sets them. */
export interface AlarmSettings {
  newKinds: boolean;
  spikes: boolean;
  windowMinutes: number;
  baselineHours: number;
  factor: number;
  minCount: number;
}

/** The alarm with its alerts of the last days. */
export interface AlarmView {
  alarm: AlarmSettings & { watchedFrom: string; changedAt: string; ticketId: string | null };
  days: number;
  alerts: AlertView[];
}

/** Where a factory job of a sample is shown: the platform's course, or the organisation. */
export type FactoryTargets = Record<string, { topicId: string | null; tenantId: string | null }>;

/** A kind with its samples, the organisations it touched (names only for admins), its alerts and its jobs' places. */
export interface EventDetail extends Omit<EventKind, "tenants"> {
  stack: string | null;
  stateAt: string | null;
  reducedAt: string | null;
  samples: EventSample[];
  jobs: FactoryTargets;
  alerts: AlertView[];
  tenants: { id: string; count: number; lastSeen: string; name?: string | null }[];
}

/** A job as the events name it, with where it is shown (GET /api/logs/events/jobs/:id). */
export interface JobTarget {
  id: string;
  kind: "factory" | "platform" | null;
  jobKind: string | null;
  status: string | null;
  topicId: string | null;
  tenantId: string | null;
  requestId: string | null;
}

/** Where a sample's job is shown in the console, or null: a platform job's page, a course, an organisation. */
export function jobHref(job: { kind: string; id: string }, targets: FactoryTargets = {}): string | null {
  if (job.kind.startsWith("platform.")) return `/jobs/${encodeURIComponent(job.id)}`;
  const target = targets[job.id];
  if (target?.topicId) return `/kits/${encodeURIComponent(target.topicId)}`;
  if (target?.tenantId) return `/organisations?id=${encodeURIComponent(target.tenantId)}`;
  return null;
}

/** The list of one job's kinds: its link (the last 90 days). */
export const jobEventsHref = (jobId: string) => `/logs/events?days=90&job=${encodeURIComponent(jobId)}`;

/** Every kept occurrence of one request. */
export interface RequestEvents {
  requestId: string;
  events: (EventSample & { fingerprint: string; component: string; code: string | null })[];
}

/** The list's filters: all but the period optional. */
export interface EventFilter {
  days: number;
  component?: string | undefined;
  host?: string | undefined;
  level?: string | undefined;
  state?: string | undefined;
  tenant?: string | undefined;
  job?: string | undefined;
  requestId?: string | undefined;
  before?: string | undefined;
}

/** The query of /api/logs/events: only what is set, trimmed. */
export function eventQuery(f: EventFilter): string {
  const p = new URLSearchParams({ days: String(f.days) });
  for (const k of ["component", "host", "level", "state", "tenant", "job", "requestId", "before"] as const) {
    const v = f[k]?.trim();
    if (v) p.set(k, v);
  }
  return `?${p.toString()}`;
}

/** The list's filter from a link's query (`?job=…&days=90`); what doesn't fit is left out. */
export function filterFromSearch(search: string): EventFilter {
  const p = new URLSearchParams(search);
  const days = Number(p.get("days"));
  const f: EventFilter = { days: (EVENT_DAYS as readonly number[]).includes(days) ? days : 7 };
  for (const k of ["component", "host", "level", "state", "tenant", "job", "requestId"] as const) {
    const v = p.get(k)?.trim();
    if (v && /^[A-Za-z0-9_.:-]{1,64}$/.test(v)) f[k] = v;
  }
  return f;
}

/** Whether a text is a request id the API takes (its X-Request-Id), for the lookup's field. */
export const isRequestId = (text: string) => /^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$/.test(text.trim());

/** The tone of a level's badge. */
export function levelTone(level: string): string {
  if (level === "fatal") return "bg-red-100 text-red-900";
  if (level === "error") return "bg-amber-100 text-amber-900";
  return "bg-slate-100 text-slate-700";
}
