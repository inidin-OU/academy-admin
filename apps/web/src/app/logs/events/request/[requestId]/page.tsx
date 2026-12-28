"use client";

// Logs → Errors and events, one request: everything its id left in the store, across parts and servers.
import Link from "next/link";
import { useCallback } from "react";
import { useParams } from "next/navigation";
import { Alert, Shell, Title, useData } from "@/components/shell";
import { RequestLines } from "@/components/log-fetch";
import { SampleTable } from "@/components/ops-events";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { RequestEvents } from "@/lib/ops-events";

/** One request (Logs → Errors and events, ADR 0049): every kept error and warning with its id, across parts and servers. */
export default function RequestEventsPage() {
  return (
    <Shell>
      <RequestBody />
    </Shell>
  );
}

function RequestBody() {
  const { requestId } = useParams<{ requestId: string }>();
  const load = useCallback(
    () => api<RequestEvents>(`/logs/events/requests/${encodeURIComponent(requestId)}`),
    [requestId],
  );
  const { data, error } = useData(load);
  return (
    <>
      <Title title={t("opsEvents.request.title")} intro={t("opsEvents.request.intro")} />
      <p className="font-mono text-sm">{decodeURIComponent(requestId)}</p>
      <Link href="/logs/events" className="text-sm text-sky-800 hover:underline">
        {t("opsEvents.detail.back")}
      </Link>
      <Alert text={error} />
      {data &&
        (data.events.length ? (
          <SampleTable samples={data.events} />
        ) : (
          <p className="text-sm text-slate-500">{t("opsEvents.request.none")}</p>
        ))}
      <RequestLines requestId={decodeURIComponent(requestId)} />
    </>
  );
}
