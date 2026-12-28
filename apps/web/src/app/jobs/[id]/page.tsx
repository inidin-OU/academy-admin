"use client";

// A platform job's page: what the console asked the portal for, how it ended, and its errors and events.
import { useCallback } from "react";
import { useParams } from "next/navigation";
import { Alert, bytes, card, Shell, Title, useData, when } from "@/components/shell";
import { Fold } from "@/components/fold";
import { JobEventsLink } from "@/components/ops-event-links";
import { api } from "@/lib/api";
import { errorText, t, type MessageKey } from "@/lib/i18n";
import type { Job } from "@/lib/jobs";

/**
 * One platform job: what was asked, by whom, how it ended, its result as the portal wrote it, and a link to its
 * errors and events (ADR 0053).
 */
export default function JobPage() {
  return (
    <Shell>
      <JobBody />
    </Shell>
  );
}

function JobBody() {
  const { id } = useParams<{ id: string }>();
  const load = useCallback(() => api<{ job: Job }>(`/jobs/${id}`).then((r) => r.job), [id]);
  const { data: job, error } = useData(load);
  const row = "grid grid-cols-[10rem_1fr] gap-2 px-4 py-1.5";
  return (
    <>
      <Title title={t("job.title")} intro={t("job.intro")} />
      <Alert text={error} />
      {job && (
        <>
          <dl className={`${card} divide-y divide-slate-100 text-sm`}>
            <div className={row}>
              <dt className="text-slate-500">{t("job.kind")}</dt>
              <dd className="font-mono text-xs">{job.kind}</dd>
            </div>
            <div className={row}>
              <dt className="text-slate-500">{t("job.status")}</dt>
              <dd>{t(`log.jobStatus.${job.status}` as MessageKey)}</dd>
            </div>
            <div className={row}>
              <dt className="text-slate-500">{t("job.requestedBy")}</dt>
              <dd>{job.requestedBy}</dd>
            </div>
            <div className={row}>
              <dt className="text-slate-500">{t("job.created")}</dt>
              <dd>{when(job.createdAt)}</dd>
            </div>
            <div className={row}>
              <dt className="text-slate-500">{t("job.started")}</dt>
              <dd>{when(job.startedAt)}</dd>
            </div>
            <div className={row}>
              <dt className="text-slate-500">{t("job.finished")}</dt>
              <dd>{when(job.finishedAt)}</dd>
            </div>
            {job.status === "failed" && (
              <div className={row}>
                <dt className="text-slate-500">{t("job.error")}</dt>
                <dd className="text-amber-900">
                  {errorText(job.code ?? "job_failed")}
                  {job.detail && <span className="block text-xs text-slate-600">{job.detail}</span>}
                </dd>
              </div>
            )}
          </dl>
          <JobEventsLink jobId={id} />
          {job.result ? (
            <Fold
              title={t("job.result")}
              meta={bytes(new TextEncoder().encode(JSON.stringify(job.result)).length)}
              card
            >
              <pre className="overflow-x-auto font-mono text-xs">{JSON.stringify(job.result, null, 2)}</pre>
            </Fold>
          ) : (
            <Fold title={t("job.result")} meta={t("job.noResult")} card />
          )}
        </>
      )}
    </>
  );
}
