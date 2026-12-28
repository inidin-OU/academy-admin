"use client";

// The links between a job and its errors (ADR 0053): from a factory or platform job to its kinds under Logs → Errors
// and events, and from that list back to the job and the request that started it.
import Link from "next/link";
import { useCallback } from "react";
import { card, useData, useMay } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { jobEventsHref, type JobTarget } from "@/lib/ops-events";

/** "Errors and events of this job": for those who read the logs (global administrators and auditors). */
export function JobEventsLink({ jobId }: { jobId: string }) {
  const may = useMay("logs", "read");
  if (!may) return null;
  return (
    <Link href={jobEventsHref(jobId)} className="text-sm text-sky-800 hover:underline">
      {t("opsEvents.jobLinks.events")}
    </Link>
  );
}

/** Where the job is shown: a platform job's page, the platform's course, or the organisation; null if nowhere. */
function targetHref(job: JobTarget): string | null {
  if (job.kind === "platform") return `/jobs/${encodeURIComponent(job.id)}`;
  if (job.topicId) return `/kits/${encodeURIComponent(job.topicId)}`;
  if (job.tenantId) return `/organisations?id=${encodeURIComponent(job.tenantId)}`;
  return null;
}

/** Above the list filtered by one job: what the job is, a link back to it, and the request that started it. */
export function JobHeader({ jobId }: { jobId: string }) {
  const load = useCallback(
    () => api<{ job: JobTarget }>(`/logs/events/jobs/${encodeURIComponent(jobId)}`).then((r) => r.job),
    [jobId],
  );
  const { data: job } = useData(load);
  if (!job) return null;
  const href = targetHref(job);
  const what =
    job.kind === "factory"
      ? t("opsEvents.jobLinks.factory", { kind: job.jobKind ?? "", status: job.status ?? "" })
      : job.kind === "platform"
        ? t("opsEvents.jobLinks.platform", { kind: job.jobKind ?? "", status: job.status ?? "" })
        : t("opsEvents.jobLinks.unknown");
  return (
    <div className={`${card} flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-2 text-sm`}>
      <span className="font-semibold">{t("opsEvents.jobLinks.title")}</span>
      <span>{what}</span>
      <span className="font-mono text-xs text-slate-500">{job.id}</span>
      {href && (
        <Link href={href} className="text-sky-800 hover:underline">
          {job.kind === "factory" && !job.topicId ? t("opsEvents.jobLinks.organisation") : t("opsEvents.jobLinks.open")}
        </Link>
      )}
      {job.requestId && (
        <Link href={`/logs/events/request/${job.requestId}`} className="text-sky-800 hover:underline">
          {t("opsEvents.jobLinks.request")}
        </Link>
      )}
    </div>
  );
}
