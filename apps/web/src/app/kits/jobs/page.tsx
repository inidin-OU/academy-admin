"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { Alert, card, field, Shell, Title, useMay, useData } from "@/components/shell";
import { JobCard } from "@/components/kits";
import { Fold } from "@/components/fold";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { JOB_FILTERS, type KitJob } from "@/lib/kits";

/**
 * What the course factory works on: one line per course with how many of its jobs work, wait in line,
 * wait for a person or failed, and a link to the course. Every single job only on request.
 */
export default function KitJobsPage() {
  return (
    <Shell>
      <KitJobsBody />
    </Shell>
  );
}

interface Course {
  topicId: string;
  title: string;
  working: number;
  inLine: number;
  waiting: number;
  failed: number;
}

function byCourse(jobs: KitJob[]): Course[] {
  const out = new Map<string, Course>();
  for (const j of jobs) {
    const c = out.get(j.topicId) ?? {
      topicId: j.topicId,
      title: j.topicTitle,
      working: 0,
      inLine: 0,
      waiting: 0,
      failed: 0,
    };
    if (j.status === "waiting") c.waiting++;
    else if (j.status === "failed") c.failed++;
    else if (j.working) c.working++;
    else if (j.status === "queued" || j.status === "running") c.inLine++;
    out.set(j.topicId, c);
  }
  return [...out.values()];
}

function KitJobsBody() {
  const [status, setStatus] = useState<(typeof JOB_FILTERS)[number] | "">("active");
  const load = useCallback(async () => {
    const [shown, active, failed] = await Promise.all([
      api<{ jobs: KitJob[] }>(`/kits/jobs${status ? `?status=${status}` : ""}`).then((r) => r.jobs),
      api<{ jobs: KitJob[] }>("/kits/jobs?status=active").then((r) => r.jobs),
      api<{ jobs: KitJob[] }>("/kits/jobs?status=failed").then((r) => r.jobs),
    ]);
    return { shown, courses: byCourse([...active, ...failed]) };
  }, [status]);
  const { data, error, busy, act } = useData(load);
  const write = useMay("kits");
  return (
    <>
      <Title title={t("kits.jobs.allTitle")} intro={t("kits.jobs.byCourseIntro")} />
      <Alert text={error} />
      {data && data.courses.length === 0 && <p className="text-sm text-slate-500">{t("kits.jobs.idle")}</p>}
      {data && data.courses.length > 0 && (
        <ul className={`${card} divide-y divide-slate-100`}>
          {data.courses.map((c) => (
            <li key={c.topicId} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-3 text-sm">
              <Link className="font-semibold underline" href={`/kits/${c.topicId}`}>
                {c.title}
              </Link>
              {c.working > 0 && (
                <span className="text-sky-700">{t("kits.jobs.counts.working", { count: c.working })}</span>
              )}
              {c.inLine > 0 && (
                <span className="text-slate-600">{t("kits.jobs.counts.inLine", { count: c.inLine })}</span>
              )}
              {c.waiting > 0 && (
                <span className="text-amber-700">{t("kits.jobs.counts.waiting", { count: c.waiting })}</span>
              )}
              {c.failed > 0 && (
                <span className="text-red-700">{t("kits.jobs.counts.failed", { count: c.failed })}</span>
              )}
              <Link className="ml-auto text-brand-600 underline" href={`/kits/${c.topicId}`}>
                {t("kits.jobs.openCourse")}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {/* Its content is always there: a Fold without children is a plain row that can't be opened. */}
      <Fold
        title={t("kits.jobs.everyJob")}
        meta={
          data
            ? `${status ? t(`kits.states.${status}`) : t("kits.jobs.all")} · ${t("ui.shown", { count: data.shown.length })}`
            : undefined
        }
      >
        {data && (
          <div className="space-y-2">
            <label className="flex items-center gap-2">
              {t("kits.jobs.filter")}
              <select className={field} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                <option value="">{t("kits.jobs.all")}</option>
                {JOB_FILTERS.map((s) => (
                  <option key={s} value={s}>
                    {t(`kits.states.${s}`)}
                  </option>
                ))}
              </select>
            </label>
            {data?.shown.length === 0 && <p className="text-slate-500">{t("kits.jobs.none")}</p>}
            <ul className="space-y-2">
              {data?.shown.map((j) => (
                <JobCard key={j.id} job={j} write={write} busy={busy} act={act} topic />
              ))}
            </ul>
          </div>
        )}
      </Fold>
    </>
  );
}
