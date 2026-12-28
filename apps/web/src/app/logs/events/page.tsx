"use client";

// Logs → Errors and events: the platform's errors and warnings by kind, filtered, and the lookup of one request.
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, field, quiet, Shell, Title, useData } from "@/components/shell";
import { AlarmFold } from "@/components/ops-event-alarm";
import { JobHeader } from "@/components/ops-event-links";
import { EventFilters, KindTable } from "@/components/ops-events";
import { api, ApiError } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";
import {
  eventQuery,
  filterFromSearch,
  isRequestId,
  type EventFilter,
  type EventKind,
  type EventPage,
} from "@/lib/ops-events";

/**
 * Logs → Errors and events (the API's ops-events.ts, ADR 0049): the platform's errors and warnings grouped by kind,
 * filtered, newest first, and the lookup of one request; the alarm's alerts and settings (ADR 0053). A link may set
 * the filters (`?job=…&days=90` from a job's page). Admins and auditors read it; reading it is logged.
 */
export default function OpsEventsPage() {
  return (
    <Shell>
      <Title title={t("opsEvents.title")} intro={t("opsEvents.intro")} />
      <RequestLookup />
      <AlarmFold />
      <OpsEvents />
      <p className="text-sm text-slate-500">{t("opsEvents.readNote")}</p>
    </Shell>
  );
}

/** A request's id typed in: opens every occurrence of that request. */
function RequestLookup() {
  const router = useRouter();
  const [id, setId] = useState("");
  const [wrong, setWrong] = useState(false);
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!isRequestId(id)) return setWrong(true);
        router.push(`/logs/events/request/${encodeURIComponent(id.trim())}`);
      }}
    >
      <input
        className={`${field} w-full min-w-0 sm:w-80`}
        value={id}
        placeholder={t("opsEvents.lookupHint")}
        aria-label={t("opsEvents.lookup")}
        onChange={(e) => {
          setId(e.target.value);
          setWrong(false);
        }}
      />
      <button type="submit" className={quiet}>
        {t("opsEvents.open")}
      </button>
      {wrong && <span className="text-sm text-amber-900">{t("opsEvents.badRequestId")}</span>}
    </form>
  );
}

/** The kinds with the filters and the next pages. */
function OpsEvents() {
  // The filters come from the address once the page runs in the browser (a link from a job sets them).
  const [filter, setFilter] = useState<EventFilter | null>(null);
  useEffect(() => setFilter(filterFromSearch(window.location.search)), []);
  const first = useCallback(
    () => (filter ? api<EventPage>(`/logs/events${eventQuery(filter)}`) : Promise.resolve(null)),
    [filter],
  );
  const { data: page, error } = useData(first);
  const [older, setOlder] = useState<{ kinds: EventKind[]; next: string | null } | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const kinds = [...(page?.kinds ?? []), ...(older?.kinds ?? [])];
  const next = older ? older.next : (page?.next ?? null);
  async function loadOlder(before: string) {
    if (!filter) return;
    setBusy(true);
    setMoreError(null);
    try {
      const r = await api<EventPage>(`/logs/events${eventQuery({ ...filter, before })}`);
      setOlder((o) => ({ kinds: [...(o?.kinds ?? []), ...r.kinds], next: r.next }));
    } catch (err) {
      setMoreError(errorText(err instanceof ApiError ? err.code : "error"));
    } finally {
      setBusy(false);
    }
  }
  if (!filter) return null;
  return (
    <section className="space-y-3">
      {filter.job && <JobHeader key={filter.job} jobId={filter.job} />}
      <EventFilters
        filter={filter}
        components={page?.components ?? []}
        hosts={page?.hosts ?? []}
        onChange={(f) => {
          setOlder(null);
          setFilter(f);
        }}
      />
      <Alert text={error ?? moreError} />
      {page &&
        (kinds.length === 0 ? (
          <p className="text-sm text-slate-500">{t("opsEvents.none")}</p>
        ) : (
          <KindTable kinds={kinds} />
        ))}
      {next && (
        <button type="button" className={quiet} disabled={busy} onClick={() => void loadOlder(next)}>
          {t("opsEvents.more")}
        </button>
      )}
    </section>
  );
}
