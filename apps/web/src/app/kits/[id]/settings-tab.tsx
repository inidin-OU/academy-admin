"use client";

/** The settings tab: budget, design, lab, projects, and archiving or deleting the course. */
import { useState } from "react";
import { field, quiet, when } from "@/components/shell";
import { FormDialog, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { euro, LEVELS, type KitAct as Act, type Overview } from "@/lib/kits";
import { BudgetForm } from "./status-band";
import { LabEnvironmentLine } from "./lab-environment";
import type { Topic } from "./model";
import { ProjectRow } from "./project-row";
import type { DialogState } from "@/components/dialog";

/** The budget: spent of how much; who may, sets it. */
function BudgetFold({
  topic,
  o,
  write,
  busy,
  act,
}: {
  topic: Topic;
  o: Overview;
  write: boolean;
  busy: boolean;
  act: Act;
}) {
  return (
    <Fold
      id="budget"
      title={t("kits.course.budget.title")}
      tone={o.budget === null ? "warn" : "default"}
      meta={
        o.budget !== null
          ? t("kits.course.ofBudget", { spent: euro(o.spent), budget: euro(o.budget) })
          : t("kits.course.noBudget", { spent: euro(o.spent) })
      }
    >
      {write ? (
        <BudgetForm topicId={topic.id} o={o} busy={busy} act={act} />
      ) : (
        <p>
          {o.budget !== null
            ? t("kits.course.ofBudget", { spent: euro(o.spent), budget: euro(o.budget) })
            : t("kits.course.noBudget", { spent: euro(o.spent) })}
        </p>
      )}
    </Fold>
  );
}

/** The course's design: goal, level, hours, and starting it (again). */
function DesignFold({
  topic,
  o,
  write,
  planRunning,
  onOpen,
}: {
  topic: Topic;
  o: Overview;
  write: boolean;
  planRunning: boolean;
  onOpen: () => void;
}) {
  return (
    <Fold
      id="design"
      title={topic.plan ? t("kits.course.redesign") : t("kits.course.start.design")}
      meta={
        topic.plan
          ? `${topic.plan.goal} · ${t("kits.plan.summary", { level: topic.plan.targetLevel, hours: topic.plan.hours, at: when(topic.plan.plannedAt) })}`
          : undefined
      }
      aside={
        write &&
        !planRunning && (
          <button type="button" className={quiet} onClick={onOpen}>
            {t(topic.plan ? "kits.plan.again" : "kits.plan.start")}
          </button>
        )
      }
    >
      {topic.plan && (
        <p className="text-slate-600">
          {topic.plan.goal} ·{" "}
          {t("kits.plan.summary", {
            level: topic.plan.targetLevel,
            hours: topic.plan.hours,
            at: when(topic.plan.plannedAt),
          })}
        </p>
      )}
      {topic.plan && <More text={t("kits.course.redesignHint")} className="text-xs text-slate-500" />}
      {planRunning && <p className="text-slate-500">{t("kits.plan.running")}</p>}
      {write && !planRunning && o.budget === null && (
        <p className="text-xs text-amber-800">{t("kits.course.budget.needed")}</p>
      )}
    </Fold>
  );
}

/** The design's form: goal, audience, level, hours, notes, step by step. */
function DesignDialog({
  topic,
  o,
  dialog,
  onSubmit,
}: {
  topic: Topic;
  o: Overview;
  dialog: DialogState;
  onSubmit: (f: FormData) => Promise<void>;
}) {
  return (
    <FormDialog
      {...dialog.props}
      size="lg"
      title={topic.plan ? t("kits.course.redesign") : t("kits.course.start.design")}
      description={topic.plan ? t("kits.course.redesignHint") : undefined}
      submitLabel={t(topic.plan ? "kits.plan.again" : "kits.plan.start")}
      disabled={o.budget === null}
      onSubmit={onSubmit}
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 sm:col-span-2">
          {t("kits.plan.goal")}
          <input className={field} name="goal" required maxLength={1000} defaultValue={topic.plan?.goal} />
        </label>
        <label className="grid gap-1 sm:col-span-2">
          {t("kits.plan.audience")}
          <input className={field} name="audience" required maxLength={2000} defaultValue={topic.plan?.audience} />
        </label>
        <label className="grid gap-1">
          {t("kits.plan.level")}
          <select className={field} name="targetLevel" defaultValue={topic.plan?.targetLevel ?? "advanced"}>
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {t(`kits.levels.${l}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          {t("kits.plan.hours")}
          <input
            className={field}
            name="hours"
            type="number"
            min={4}
            max={200}
            defaultValue={topic.plan?.hours ?? 30}
          />
        </label>
        <label className="grid gap-1 sm:col-span-2">
          {t("kits.notes")}
          <input className={field} name="notes" maxLength={4000} />
        </label>
        <label className="flex items-center gap-1 sm:col-span-2">
          <input type="checkbox" name="stepwise" defaultChecked />
          {t("kits.stepwise")}
        </label>
        {o.budget === null && <p className="text-xs text-amber-800 sm:col-span-2">{t("kits.course.budget.needed")}</p>}
      </div>
    </FormDialog>
  );
}

/** The lab environment, and taking it from the design. */
function LabFold({ topic, write, busy, act }: { topic: Topic; write: boolean; busy: boolean; act: Act }) {
  return (
    <Fold
      id="lab"
      title={t("kits.lab.title")}
      meta={
        topic.labEnvironment
          ? `${topic.labEnvironment.key} v${topic.labEnvironment.version} · ${t(`kits.lab.image.${topic.labEnvironment.imageStatus}` as MessageKey)}`
          : t("kits.lab.none")
      }
    >
      <LabEnvironmentLine env={topic.labEnvironment} />
      {write && topic.plan?.didactics?.environment && (
        <p>
          {t("kits.lab.design", {
            choice: [topic.plan.didactics.environment.base, ...topic.plan.didactics.environment.blocks].join(", "),
          })}{" "}
          <button
            type="button"
            className={quiet}
            disabled={busy}
            onClick={() => void act(() => api(`/kits/${topic.id}/environment-from-design`, {}))}
          >
            {t("kits.lab.fromDesign")}
          </button>
        </p>
      )}
    </Fold>
  );
}

/** Making the course, archiving or restoring it, deleting it. */
function CourseFold({
  topic,
  busy,
  act,
  remove,
  onCourse,
  made,
}: {
  topic: Topic;
  busy: boolean;
  act: Act;
  remove: () => void;
  onCourse: () => void;
  made: string | null;
}) {
  return (
    <Fold id="course" title={t("kits.course.danger")} tone="danger">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={quiet} disabled={busy} onClick={onCourse}>
          {t("kits.course.make")}
        </button>
        <button
          type="button"
          className={quiet}
          disabled={busy}
          onClick={() => void act(() => api(`/kits/${topic.id}/archive`, { archived: !topic.archivedAt }))}
        >
          {t(topic.archivedAt ? "kits.restore" : "kits.archive")}
        </button>
        <button type="button" className={`${quiet} text-red-700`} disabled={busy} onClick={remove}>
          {t("kits.delete")}
        </button>
      </div>
      {made && (
        <p role="status" className="text-emerald-800">
          {made}
        </p>
      )}
    </Fold>
  );
}

/** The course's settings: budget, design, lab, projects, and archiving or deleting it. */
export function SettingsTab({
  topic,
  o,
  write,
  decide,
  busy,
  act,
  remove,
}: {
  topic: Topic;
  o: Overview;
  write: boolean;
  decide: boolean;
  busy: boolean;
  act: Act;
  remove: () => void;
}) {
  const [made, setMade] = useState<string | null>(null);
  const design = useDialog();
  const planRunning = o.other.some((x) => x.kind === "plan" && x.status !== "failed");
  async function plan(f: FormData) {
    await api(`/kits/${topic.id}/plan`, {
      goal: String(f.get("goal")),
      audience: String(f.get("audience")),
      targetLevel: f.get("targetLevel"),
      hours: Number(f.get("hours")),
      notes: String(f.get("notes") ?? ""),
      stepwise: f.get("stepwise") === "on",
    });
    await act(async () => undefined);
  }
  async function course() {
    const r = (await act(() =>
      api<{ courseId: string; lessons: number; skipped: string[] }>(`/kits/${topic.id}/course`, {}),
    )) as { lessons: number; skipped: string[] } | undefined;
    if (r) setMade(t("kits.course.made", { lessons: r.lessons, skipped: r.skipped.join(", ") || "—" }));
  }
  return (
    <>
      <BudgetFold topic={topic} o={o} write={write} busy={busy} act={act} />

      <DesignFold topic={topic} o={o} write={write} planRunning={planRunning} onOpen={() => design.show()} />
      {write && !planRunning && <DesignDialog topic={topic} o={o} dialog={design} onSubmit={plan} />}

      <LabFold topic={topic} write={write} busy={busy} act={act} />

      {topic.projects.length > 0 && (
        <Fold id="projects" title={t("kits.projects.title")} meta={String(topic.projects.length)}>
          <ul className="space-y-1">
            {topic.projects.map((p) => (
              <ProjectRow key={p.key} topicId={topic.id} project={p} decide={decide} busy={busy} act={act} />
            ))}
          </ul>
        </Fold>
      )}

      {write && (
        <CourseFold topic={topic} busy={busy} act={act} remove={remove} onCourse={() => void course()} made={made} />
      )}
    </>
  );
}
