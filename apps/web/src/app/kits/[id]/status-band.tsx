"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { button, field, quiet, when } from "@/components/shell";
import { useConfirm } from "@/components/dialog";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import {
  euro,
  issueText,
  kindText,
  needsCount,
  PHASES,
  stageText,
  type KitAct,
  type Overview,
  type Phase,
} from "@/lib/kits";

export { stageText };

const duration = (minutes: number | null) =>
  minutes == null
    ? t("kits.course.unknown")
    : minutes >= 90
      ? t("kits.course.hours", { hours: Math.round(minutes / 60) })
      : t("kits.course.minutes", { minutes });

/**
 * A course's state in one band above the tabs: its phase, what the factory does now, how far it is,
 * the time left and what it cost, the next step to start, and (amber) what waits for a person.
 */
export function StatusBand({
  topicId,
  o,
  write,
  busy,
  act,
  onPlan,
  onReview,
  onActivity,
}: {
  topicId: string;
  o: Overview;
  write: boolean;
  busy: boolean;
  act: KitAct;
  onPlan: () => void;
  onReview: () => void;
  onActivity: () => void;
}) {
  const ready = o.counts.approved + o.counts.waitsApproval;
  const working = o.counts.working + o.counts.inLine + o.counts.retrying > 0;
  return (
    <section
      data-testid="kit-status"
      className={`space-y-3 rounded-2xl border bg-white px-4 py-3 shadow-sm ${needsCount(o.todo) > 0 ? "border-amber-300" : "border-slate-200"}`}
    >
      <Steps phase={o.phase} />
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
        <p className="min-w-[min(18rem,100%)] flex-1">{phaseSentence(o, working)}</p>
        <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <Figure label={t("kits.course.ready")} value={t("kits.course.readyValue", { ready, total: o.total })} />
          <Figure label={t("kits.course.timeLeft")} value={working ? duration(o.etaMinutes) : "—"} />
          <Figure
            label={t("kits.course.spent")}
            value={
              o.budget !== null
                ? t("kits.course.ofBudget", { spent: euro(o.spent), budget: euro(o.budget) })
                : t("kits.course.noBudget", { spent: euro(o.spent) })
            }
          />
        </dl>
      </div>
      <Progress o={o} ready={ready} />
      {o.pausedAt && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {t("kits.course.pausedSince", { at: when(o.pausedAt) })}
        </p>
      )}
      <ActiveWork o={o} write={write} busy={busy} act={act} />
      {write && !o.pausedAt && <NextStep topicId={topicId} o={o} busy={busy} act={act} onPlan={onPlan} />}
      <NeedsYou
        topicId={topicId}
        o={o}
        write={write}
        busy={busy}
        act={act}
        onReview={onReview}
        onActivity={onActivity}
      />
    </section>
  );
}

function phaseSentence(o: Overview, working: boolean) {
  const designing = o.other.find((x) => x.kind === "plan" && x.status !== "failed");
  if (o.phase === "plan") return t(designing ? "kits.course.phaseNow.plan" : "kits.course.phaseNow.planIdle");
  if (o.phase === "write")
    return working
      ? t("kits.course.phaseNow.write", { workers: o.workers })
      : t("kits.course.phaseNow.writeIdle", { count: o.counts.notStarted });
  return t(`kits.course.phaseNow.${o.phase}` as MessageKey);
}

function Figure({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <dt className="text-slate-500">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function Progress({ o, ready }: { o: Overview; ready: number }) {
  if (o.total <= 0) return null;
  const pct = (n: number) => `${(100 * n) / o.total}%`;
  return (
    <div className="flex h-2 overflow-hidden rounded bg-slate-100" aria-hidden="true">
      <div className="bg-emerald-500" style={{ width: pct(ready) }} />
      <div className="bg-sky-400" style={{ width: pct(o.counts.working + o.counts.inLine + o.counts.retrying) }} />
      <div className="bg-red-400" style={{ width: pct(o.counts.failed + o.counts.stopped) }} />
    </div>
  );
}

/** The phases from idea to course, with the one the course is in. */
function Steps({ phase }: { phase: Phase }) {
  const at = PHASES.indexOf(phase);
  return (
    <ol className="flex gap-1">
      {PHASES.map((p, i) => (
        <li
          key={p}
          className={`flex-1 text-center text-xs ${i === at ? "font-semibold text-slate-900" : "text-slate-500"}`}
          aria-current={i === at ? "step" : undefined}
        >
          <span
            className={`mx-auto mb-1 flex h-6 w-6 items-center justify-center rounded-full border text-xs ${i < at ? "border-emerald-300 bg-emerald-50 text-emerald-800" : i === at ? "border-sky-400 bg-sky-50 text-sky-900" : "border-slate-200 text-slate-400"}`}
          >
            {i < at ? "✓" : i + 1}
          </span>
          {t(`kits.course.phases.${p}`)}
        </li>
      ))}
    </ol>
  );
}

/** Halts everything of the course at once, or lets it go on where it stopped. */
export function PauseButton({ topicId, o, busy, act }: { topicId: string; o: Overview; busy: boolean; act: KitAct }) {
  const active =
    o.counts.working +
      o.counts.inLine +
      o.counts.retrying +
      o.other.filter((x) => x.status === "queued" || x.status === "running").length >
    0;
  if (!o.pausedAt && !active) return null;
  const set = (paused: boolean) => void act(() => api(`/kits/${topicId}/pause`, { paused }, "PUT"));
  return o.pausedAt ? (
    <button type="button" className={`${button} ml-auto`} disabled={busy} onClick={() => set(false)}>
      {t("kits.course.resume")}
    </button>
  ) : (
    <button
      type="button"
      className={`${quiet} ml-auto border-amber-300 text-amber-800`}
      title={t("kits.course.pauseHint")}
      disabled={busy}
      onClick={() => set(true)}
    >
      {t("kits.course.pause")}
    </button>
  );
}

/** Every piece of work at a worker right now, each with its own stop; how many more wait in line. */
function ActiveWork({ o, write, busy, act }: { o: Overview; write: boolean; busy: boolean; act: KitAct }) {
  const ask = useConfirm();
  const items = [
    ...o.now.map((n) => ({
      jobId: n.jobId,
      text: n.step
        ? t("kits.course.nowItem", {
            number: n.number,
            title: n.title,
            stage: stageText(n.stage),
            step: n.step,
            steps: n.steps,
          })
        : `${n.number} ${n.title} (${stageText(n.stage)})`,
    })),
    ...o.other
      .filter((x) => x.working)
      .map((x) => ({
        jobId: x.id,
        text: `${kindText(x.kind)}${x.stage ? ` (${stageText(x.stage) || x.stage})` : ""}`,
      })),
  ];
  const line =
    o.counts.inLine +
    o.counts.retrying +
    o.other.filter((x) => !x.working && (x.status === "queued" || x.status === "running")).length;
  if (!items.length && !line) return null;
  async function stop(jobId: string) {
    if (!(await ask.confirm({ title: t("ui.confirm"), body: t("kits.course.stopConfirm"), danger: true }))) return;
    void act(() => api(`/kits/jobs/${jobId}/cancel`, {}));
  }
  return (
    <div className="text-sm">
      {ask.element}
      {items.length > 0 && <p className="mb-1 text-slate-500">{t("kits.course.workingNow")}</p>}
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
        {items.map((i) => (
          <li key={i.jobId} className="flex items-center gap-3 px-3 py-1.5">
            <span className="text-sky-700" aria-hidden="true">
              ↻
            </span>
            <span className="flex-1">{i.text}</span>
            {write && (
              <button
                type="button"
                className="text-xs text-red-700 underline"
                disabled={busy}
                onClick={() => stop(i.jobId)}
              >
                {t("kits.course.stop")}
              </button>
            )}
          </li>
        ))}
        {line > 0 && (
          <li className="px-3 py-1.5 text-slate-500">
            {o.pausedAt ? t("kits.course.states.paused") : t("kits.course.queued", { count: line })}
          </li>
        )}
      </ul>
    </div>
  );
}

/** The one thing to start now, with what it does: a budget first, then the design or the blocks. */
function NextStep({
  topicId,
  o,
  busy,
  act,
  onPlan,
}: {
  topicId: string;
  o: Overview;
  busy: boolean;
  act: KitAct;
  onPlan: () => void;
}) {
  const waiting = o.counts.notStarted > 0 && o.counts.working + o.counts.inLine + o.counts.retrying === 0;
  if (o.budget === null) return <BudgetForm topicId={topicId} o={o} busy={busy} act={act} />;
  if (o.phase === "plan" && !o.other.some((x) => x.kind === "plan"))
    return (
      <button type="button" className={button} onClick={onPlan}>
        {t("kits.course.start.design")}
      </button>
    );
  if (!waiting || o.todo.budgetUsed) return null;
  return (
    <div className="space-y-1 border-t border-slate-100 pt-3">
      <button
        type="button"
        className={button}
        disabled={busy}
        onClick={() => void act(() => api(`/kits/${topicId}/jobs`, { kind: "write" }))}
      >
        {t("kits.course.start.writeAll", { count: o.counts.notStarted })}
      </button>
      <p className="text-xs text-slate-500">
        {o.blockMinutes
          ? t("kits.course.start.writeAllHint", { minutes: o.blockMinutes, workers: o.workers })
          : t("kits.course.start.writeAllHintNoPace")}
      </p>
      {o.blockEstimate && (
        <p className="text-xs text-slate-600" data-testid="kit-write-estimate">
          {t(o.blockEstimate.rough ? "kits.course.start.estimateRough" : "kits.course.start.estimate", {
            block: euro(o.blockEstimate.eur),
            total: euro(o.blockEstimate.eur * o.counts.notStarted),
            count: o.counts.notStarted,
          })}
          {!o.blockEstimate.complete && ` ${t("kits.course.start.estimatePartial")}`}
        </p>
      )}
      {!!o.blockEstimate?.issues.length && (
        <p className="text-xs text-amber-800" data-testid="kit-write-issues">
          {t("kits.course.start.issuesBefore", { issues: o.blockEstimate.issues.map(issueText).join("; ") })}
        </p>
      )}
    </div>
  );
}

/** The course's budget: one number for everything it spends. */
export function BudgetForm({ topicId, o, busy, act }: { topicId: string; o: Overview; busy: boolean; act: KitAct }) {
  const [note, setNote] = useState<string | null>(null);
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const budget = Number(new FormData(e.currentTarget).get("budget"));
    void act(() =>
      api<{ resumed: number }>(`/kits/${topicId}/budget`, { budget }, "PUT").then((r) =>
        setNote(r.resumed ? t("kits.course.budget.resumed", { count: r.resumed }) : null),
      ),
    );
  }
  const suggested = Math.max(10, Math.ceil((o.budget ?? o.spent) + Math.max(10, o.spent * 0.5)));
  return (
    <form className="space-y-1 border-t border-slate-100 pt-3 text-sm" onSubmit={save}>
      <p className="font-medium">
        {o.budget === null ? t("kits.course.budget.needed") : t("kits.course.budget.title")}
      </p>
      <p className="text-xs text-slate-500">{t("kits.course.budget.hint")}</p>
      {o.blockEstimate && o.counts.notStarted > 0 && (
        <p className="text-xs text-slate-600">
          {t("kits.course.budget.estimate", {
            count: o.counts.notStarted,
            total: euro(o.blockEstimate.eur * o.counts.notStarted),
          })}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1">
          {t("kits.course.budget.label")}
          <input
            className={`${field} w-28`}
            name="budget"
            type="number"
            min={1}
            max={10000}
            step={1}
            required
            defaultValue={suggested}
          />
        </label>
        <button className={button} disabled={busy}>
          {o.budget === null ? t("kits.course.budget.set") : t("kits.course.budget.raise")}
        </button>
      </div>
      {note && (
        <p role="status" className="text-xs text-emerald-800">
          {note}
        </p>
      )}
    </form>
  );
}

/** Only what a person has to do, each with its one action. */
function NeedsYou({
  topicId,
  o,
  write,
  busy,
  act,
  onReview,
  onActivity,
}: {
  topicId: string;
  o: Overview;
  write: boolean;
  busy: boolean;
  act: KitAct;
  onReview: () => void;
  onActivity: () => void;
}) {
  const items: ReactNode[] = [];
  if (o.todo.approve > 0)
    items.push(
      <Item
        key="approve"
        text={t("kits.course.todo.approve", { count: o.todo.approve })}
        action={
          <button type="button" className="underline" onClick={onReview}>
            {t("kits.course.review")}
          </button>
        }
      />,
    );
  if (o.todo.look.length > 0)
    items.push(
      <Item
        key="look"
        text={t("kits.course.todo.look", { count: o.todo.look.length })}
        action={
          <button type="button" className="underline" onClick={onReview}>
            {t("kits.course.open")}
          </button>
        }
      />,
    );
  if (o.todo.stopped.length > 0 || o.todo.budgetUsed)
    items.push(
      <li key="budget" className="space-y-1">
        <p>
          {o.todo.budgetUsed
            ? t("kits.course.todo.budgetUsed")
            : t("kits.course.todo.stopped", { count: o.todo.stopped.length })}
        </p>
        {write && !o.todo.budgetUsed && o.todo.stopped.length > 0 && (
          <ul className="space-y-1 pl-3">
            {o.todo.stopped.map((st) => {
              const b = o.modules.flatMap((m) => m.blocks).find((x) => x.jobId === st.jobId);
              return (
                <li key={st.jobId} className="flex flex-wrap items-baseline gap-2">
                  <span>
                    {st.number} {st.title}
                  </span>
                  <button
                    type="button"
                    className="ml-auto underline"
                    title={t("kits.goOn.hint")}
                    disabled={busy || !b}
                    onClick={() => b && void act(() => api(`/kits/${topicId}/blocks/${b.key}/go-on`, { more: 3 }))}
                  >
                    {t("kits.goOn.button")} (+3 €)
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {write && o.budget !== null && <BudgetForm topicId={topicId} o={o} busy={busy} act={act} />}
      </li>,
    );
  for (const f of o.todo.failed)
    items.push(
      <Item
        key={f.jobId}
        text={t("kits.course.todo.failed", { number: f.number, title: f.title })}
        detail={f.error ? f.error.split("\n")[0]!.slice(0, 200) : null}
        action={
          write ? (
            <button
              type="button"
              className="underline"
              title={t("kits.course.tryAgainHint")}
              disabled={busy}
              onClick={() => void act(() => api(`/kits/jobs/${f.jobId}/retry`, {}))}
            >
              {t("kits.course.tryAgain")}
            </button>
          ) : null
        }
      />,
    );
  for (const s of o.todo.atStep)
    items.push(
      <Item
        key={s.jobId}
        text={t("kits.course.todo.atStep", {
          title: s.number ? `${s.number} ${s.title}` : kindText(s.title),
        })}
        action={
          <button type="button" className="underline" onClick={onActivity}>
            {t("kits.course.open")}
          </button>
        }
      />,
    );
  if (!items.length) return null;
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
      <h2 className="mb-1 font-semibold">
        {t("kits.course.needsYou")} · {items.length}
      </h2>
      <ul className="space-y-1.5">{items}</ul>
    </div>
  );
}

function Item({ text, detail, action }: { text: string; detail?: string | null; action?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-3">
      <span>{text}</span>
      {detail && <span className="text-xs text-amber-800">{detail}</span>}
      {action && <span className="ml-auto">{action}</span>}
    </li>
  );
}
