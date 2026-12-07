"use client";

import { useState } from "react";
import { Alert, card, danger, heading, quiet } from "@/components/shell";
import { useConfirm } from "@/components/dialog";
import { More } from "@/components/parts";
import { api, ApiError } from "@/lib/api";
import { apiErrorText, t } from "@/lib/i18n";

/*
 * Courses keep their lab image version (ADR 0014; the portal's ADR 0517). For a security fix the operator
 * moves every running course to its environment's newest built version: the preview first, then the move.
 * Both are platform jobs the portal runs; it tells the trainers.
 */

interface BehindTask {
  taskId: string;
  title: string;
  className: string;
  organisation: string;
  copies: number;
}
interface Behind {
  tasks: BehindTask[];
  projects: number;
}
interface Moved {
  tasks: number;
  copies: number;
  projects: number;
}
/** A platform job's answer: done (with its result) or still on its way (202). */
interface JobAnswer<T> {
  job: { status: string; result?: T | null };
}

const cell = "px-3 py-1.5";

export function RunningCourses({ write }: { write: boolean }) {
  const ask = useConfirm();
  const [behind, setBehind] = useState<Behind | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run<T>(fn: () => Promise<JobAnswer<T>>, done: (r: T) => void) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const { job } = await fn();
      if (job.status === "done" && job.result) done(job.result);
      else setNote(t("labImages.courses.pending"));
    } catch (err) {
      setError(apiErrorText(err instanceof ApiError ? err : null));
    } finally {
      setBusy(false);
    }
  }
  const look = () => run(() => api<JobAnswer<Behind>>("/lab/courses/behind", {}), setBehind);
  async function move() {
    const reason = await ask.prompt({
      title: t("labImages.courses.move"),
      body: t("labImages.courses.confirm"),
      confirmLabel: t("labImages.courses.move"),
      danger: true,
      reason: { label: t("labImages.courses.reason"), required: true, maxLength: 500 },
    });
    if (!reason) return;
    await run(
      () => api<JobAnswer<Moved>>("/lab/courses/move", { reason }),
      (m) => {
        setBehind(null);
        setNote(t("labImages.courses.moved", { tasks: m.tasks, copies: m.copies, projects: m.projects }));
      },
    );
  }

  const any = !!behind && (behind.tasks.length > 0 || behind.projects > 0);
  return (
    <>
      <h2 className={`${heading} mb-0`}>{t("labImages.courses.title")}</h2>
      <More text={t("labImages.courses.hint")} />
      <Alert text={error} />
      {note && <p className="text-sm text-slate-700">{note}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={quiet} disabled={!write || busy} onClick={() => void look()}>
          {t("labImages.courses.look")}
        </button>
        {any && (
          <button type="button" className={danger} disabled={!write || busy} onClick={() => void move()}>
            {t("labImages.courses.move")}
          </button>
        )}
      </div>
      {behind && !any && <p className="text-sm text-slate-600">{t("labImages.courses.none")}</p>}
      {behind && behind.tasks.length > 0 && (
        <table className={`${card} w-full overflow-hidden text-sm`}>
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th className={cell}>{t("labImages.courses.organisation")}</th>
              <th className={cell}>{t("labImages.courses.class")}</th>
              <th className={cell}>{t("labImages.courses.task")}</th>
              <th className={cell}>{t("labImages.courses.copies")}</th>
            </tr>
          </thead>
          <tbody>
            {behind.tasks.map((task) => (
              <tr key={task.taskId} className="border-t border-slate-100">
                <td className={cell}>{task.organisation}</td>
                <td className={cell}>{task.className}</td>
                <td className={cell}>{task.title}</td>
                <td className={cell}>{task.copies}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {behind && behind.projects > 0 && (
        <p className="text-sm text-slate-600">{t("labImages.courses.projects", { count: behind.projects })}</p>
      )}
      {ask.element}
    </>
  );
}
