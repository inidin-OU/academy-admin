"use client";

/** Activity and generation results for each stage of a kit. */

import { useState } from "react";
import { card, quiet, when } from "@/components/shell";
import { JobCard } from "@/components/kits";
import { JobEventsLink } from "@/components/ops-event-links";
import { useConfirm } from "@/components/dialog";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { euro, jobActions, kindText, stageText, type KitJob } from "@/lib/kits";

type Act = (fn: () => Promise<unknown>) => Promise<unknown>;

/** What the activity needs of the course: its blocks with what each covers and its versions, in the course's order. */
export interface ActivityCourse {
  blocks: {
    key: string;
    title: string;
    minutes: number;
    brief: string;
    versions: { id: string; contentVersion: number; status: string; gaps: string[] }[];
  }[];
  modules: { key: string; number: number; title: string; blocks: { key: string; number: string }[] }[];
}

/** A job's state in one word a person reads. */
function stateOf(j: KitJob): { key: string; tone: string } {
  if (j.status === "done") return { key: "done", tone: "text-emerald-700" };
  if (j.status === "failed") return { key: "failed", tone: "text-red-700" };
  if (j.status === "cancelled") return { key: "cancelled", tone: "text-slate-500" };
  if (j.status === "waiting") return { key: j.waitReason === "cost" ? "stopped" : "atStep", tone: "text-amber-700" };
  if (j.working) return { key: "working", tone: "text-sky-700" };
  if (j.error) return { key: "retrying", tone: "text-amber-700" };
  return { key: "inLine", tone: "text-slate-500" };
}

/** The note a step left that says what it made (the writer's, the last repair's). */
const made = (j: KitJob, pattern: RegExp) => [...j.log].reverse().find((l) => pattern.test(l.note))?.note ?? null;

/**
 * The factory's work on the course, by module in the course's order and then the course-wide work:
 * each entry says what the task was and what came of it; the technical log is apart, for finding
 * out what went wrong.
 */
export function KitActivity({
  jobs,
  course,
  write,
  busy,
  act,
}: {
  jobs: KitJob[];
  course: ActivityCourse;
  write: boolean;
  busy: boolean;
  act: Act;
}) {
  const blockOf = new Map(course.blocks.map((b) => [b.key, b]));
  const numberOf = new Map(course.modules.flatMap((m) => m.blocks.map((b) => [b.key, b.number] as const)));
  const groups = course.modules.map((m) => ({
    key: m.key || "other",
    title: m.key ? t("kits.course.module", { number: m.number, title: m.title }) : t("kits.course.moduleOther"),
    jobs: m.blocks.flatMap((b) => jobs.filter((j) => j.blockKey === b.key)),
  }));
  const courseWide = jobs.filter((j) => !j.blockKey || !numberOf.has(j.blockKey));
  const all = [
    ...(courseWide.length ? [{ key: "course", title: t("kits.activity.courseWide"), jobs: courseWide }] : []),
    ...groups.filter((g) => g.jobs.length),
  ];
  if (!all.length) return <p className="text-sm text-slate-500">{t("kits.jobs.none")}</p>;
  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-500">{t("kits.activity.intro")}</p>
      {all.map((g) => (
        <section key={g.key}>
          <h3 className="mb-1 text-sm font-semibold">
            {g.title}{" "}
            <span className="font-normal text-slate-500">
              · {t("kits.activity.count", { count: g.jobs.length })} ·{" "}
              {euro(g.jobs.reduce((sum, j) => sum + j.costEur, 0))}
            </span>
          </h3>
          <ul className={`${card} divide-y divide-slate-100`}>
            {g.jobs.map((j) => (
              <Entry
                key={j.id}
                job={j}
                number={j.blockKey ? (numberOf.get(j.blockKey) ?? null) : null}
                block={j.blockKey ? (blockOf.get(j.blockKey) ?? null) : null}
                write={write}
                busy={busy}
                act={act}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Entry({
  job: j,
  number,
  block,
  write,
  busy,
  act,
}: {
  job: KitJob;
  number: string | null;
  block: ActivityCourse["blocks"][number] | null;
  write: boolean;
  busy: boolean;
  act: Act;
}) {
  const [open, setOpen] = useState(false);
  const ask = useConfirm();
  const s = stateOf(j);
  const what = block ? `${number} ${block.title}` : kindText(j.kind);
  const can = jobActions(j);
  const version = block?.versions.find((v) => v.id === j.versionId) ?? null;
  return (
    <li className="text-sm">
      {ask.element}
      <button
        type="button"
        className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2 text-left hover:bg-slate-50"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="flex-1">
          {what}
          {block && <span className="text-slate-500"> · {t(`kits.jobKinds.${j.kind}` as MessageKey)}</span>}
        </span>
        <span className={`text-xs ${s.tone}`}>{t(`kits.activity.states.${s.key}` as MessageKey)}</span>
        <span className="text-xs tabular-nums text-slate-500">{euro(j.costEur)}</span>
        <span className="text-xs text-slate-400">{when(j.finishedAt ?? j.createdAt)}</span>
      </button>
      {open && (
        <div className="space-y-3 bg-slate-50 px-4 py-3">
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">{t("kits.activity.task")}</p>
            <p>{t(`kits.activity.tasks.${j.kind}` as MessageKey)}</p>
            {block?.brief && <p className="mt-1 whitespace-pre-wrap text-slate-600">{block.brief}</p>}
            {block && (
              <p className="mt-1 text-xs text-slate-500">{t("kits.block.minutes", { minutes: block.minutes })}</p>
            )}
          </div>
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">{t("kits.activity.result")}</p>
            <Result job={j} stateKey={s.key} version={version} />
          </div>
          {write && j.kind !== "plan" && (can.retry || can.cancel) && (
            <div className="flex flex-wrap gap-2">
              {can.retry && (
                <button
                  type="button"
                  className={quiet}
                  disabled={busy}
                  onClick={() => void act(() => api(`/kits/jobs/${j.id}/retry`, {}))}
                >
                  {t("kits.course.tryAgain")}
                </button>
              )}
              {can.cancel && j.kind !== "order" && (
                <button
                  type="button"
                  className={`${quiet} text-red-700`}
                  disabled={busy}
                  onClick={() =>
                    void ask
                      .confirm({ title: t("kits.course.stop"), body: t("kits.course.stopConfirm"), danger: true })
                      .then((ok) => {
                        if (ok) void act(() => api(`/kits/jobs/${j.id}/cancel`, {}));
                      })
                  }
                >
                  {t("kits.course.stop")}
                </button>
              )}
            </div>
          )}
          {/* A design waits at its steps for a person: its card has the step's output and the approve or send-back. */}
          {j.kind === "plan" && (
            <ul>
              <JobCard job={j} write={write} busy={busy} act={act} />
            </ul>
          )}
          <JobEventsLink jobId={j.id} />
          {activityDetails(j)}
        </div>
      )}
    </li>
  );
}

/** At work or waiting at a step: one line naming the step. */
const STEP_TONES: Partial<Record<string, string>> = { working: "text-sky-800", atStep: "text-amber-800" };
/** The step's name, its key where it has none. */
const stepOf = (stage: string | null) => stageText(stage ?? "write") || stage || "";

function activityDetails(j: KitJob) {
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-slate-500">{t("kits.activity.debug")}</summary>
      <div className="mt-2 space-y-2">
        <p className="text-slate-500">
          {t("kits.activity.debugIds", {
            key: j.blockKey ?? "—",
            id: j.id,
            attempts: j.attempts,
            max: j.maxAttempts,
          })}
        </p>
        {Object.keys(j.models).length > 0 && (
          <ul className="flex flex-wrap gap-x-4 text-slate-600">
            {Object.entries(j.models).map(([task, m]) => (
              <li key={task}>
                {task}: {m.provider} {m.model} · {m.calls}× · {euro(m.costEur)}
              </li>
            ))}
          </ul>
        )}
        {j.error && (
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-white p-2 text-red-800">{j.error}</pre>
        )}
        {j.log.length > 0 ? (
          <ol className="max-h-72 space-y-0.5 overflow-auto text-slate-600">
            {j.log.map((l, i) => (
              <li key={i}>
                {when(l.at)} · {l.stage} · {l.note}
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-slate-500">{t("kits.activity.noLog")}</p>
        )}
      </div>
    </details>
  );
}

/** What came of the task: the version it made with what is still missing, why it failed, or that it hasn't run. */
function Result({
  job: j,
  stateKey,
  version,
}: {
  job: KitJob;
  stateKey: string;
  version: ActivityCourse["blocks"][number]["versions"][number] | null;
}) {
  const wrote = made(j, /^wrote content version/);
  const repairs = j.log.filter((l) => l.stage === "repair" && /^round \d+/.test(l.note)).length;
  if (stateKey === "inLine") return <p className="text-slate-600">{t("kits.activity.results.notYet")}</p>;
  if (stateKey === "cancelled")
    return (
      <p className="text-slate-600">
        {j.log.length
          ? t("kits.activity.results.cancelledAfter", { steps: j.log.length })
          : t("kits.activity.results.cancelledBefore")}
      </p>
    );
  if (stateKey === "failed" || stateKey === "retrying")
    return (
      <p className="text-red-700">
        {t(stateKey === "failed" ? "kits.activity.results.failed" : "kits.activity.results.retrying", {
          error: (j.error ?? "").split("\n")[0]!.slice(0, 240),
        })}
      </p>
    );
  if (stateKey === "stopped")
    return <p className="text-amber-800">{t("kits.activity.results.stopped", { spent: euro(j.costEur) })}</p>;
  const tone = STEP_TONES[stateKey];
  if (tone)
    return <p className={tone}>{t(`kits.activity.results.${stateKey}` as MessageKey, { stage: stepOf(j.stage) })}</p>;
  return activityResults(version, wrote, repairs);
}

function activityResults(
  version: { id: string; contentVersion: number; status: string; gaps: string[] } | null,
  wrote: string | null,
  repairs: number,
) {
  return (
    <ul className="list-disc space-y-0.5 pl-5 text-slate-700">
      {version && (
        <li>
          {t("kits.activity.results.version", {
            version: version.contentVersion,
            state: t(
              `kits.course.states.${version.status === "approved" ? "approved" : version.status === "blocked" ? "blocked" : version.gaps.length ? "needsLook" : "waitsApproval"}` as MessageKey,
            ),
          })}
        </li>
      )}
      {wrote && (
        <li>{wrote.replace(/^wrote content version/, t("kits.activity.results.wrote")).replace(/ with .*$/, "")}</li>
      )}
      {repairs > 0 && <li>{t("kits.activity.results.repairs", { count: repairs })}</li>}
      {version && version.gaps.length > 0 && (
        <li className="text-amber-800">
          {t("kits.activity.results.gaps", {
            gaps: version.gaps.map((g) => t(`kits.gaps.${g}` as MessageKey)).join(", "),
          })}
        </li>
      )}
      {version && version.gaps.length === 0 && version.status === "draft" && (
        <li className="text-emerald-800">{t("kits.activity.results.allPassed")}</li>
      )}
      {!version && !wrote && <li>{t("kits.activity.results.done")}</li>}
    </ul>
  );
}
