"use client";

import Link from "next/link";
import { Alert, card, Shell, Title, useData, when } from "@/components/shell";
import { api } from "@/lib/api";
import { errorText, t, type MessageKey } from "@/lib/i18n";
import type { Job } from "@/lib/jobs";

const load = () => api<{ jobs: Job[] }>("/jobs").then((r) => r.jobs);

/** Logs → Platform jobs: the newest jobs the console asked the portal for; each opens its own page. */
export default function JobsLogPage() {
  return (
    <Shell>
      <JobsBody />
    </Shell>
  );
}

function JobsBody() {
  const { data, error } = useData(load);
  return (
    <>
      <Title title={t("logs.pages.jobs.title")} intro={t("logs.pages.jobs.intro")} />
      <Alert text={error} />
      {data &&
        (data.length === 0 ? (
          <p className="text-sm text-slate-500">{t("logs.none")}</p>
        ) : (
          <ul className={`${card} divide-y divide-slate-100 text-sm`}>
            {data.map((j) => (
              <li key={j.id} className="flex flex-wrap items-baseline gap-x-3 px-3 py-1.5">
                <span className="whitespace-nowrap text-slate-500">{when(j.createdAt)}</span>
                <Link className="font-mono text-xs text-brand-600 underline" href={`/jobs/${j.id}`}>
                  {j.kind}
                </Link>
                <span
                  className={`rounded px-1.5 py-0.5 text-xs ${j.status === "failed" ? "bg-amber-100 text-amber-900" : j.status === "done" ? "bg-emerald-50 text-emerald-900" : "bg-slate-100"}`}
                >
                  {t(`log.jobStatus.${j.status}` as MessageKey)}
                </span>
                <span className="text-slate-600">{j.requestedBy}</span>
                {j.status === "failed" && <span className="text-amber-900">{errorText(j.code ?? "job_failed")}</span>}
              </li>
            ))}
          </ul>
        ))}
    </>
  );
}
