"use client";

/** Kit generation jobs, their operator actions and file uploads. */

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { button, card, field, quiet, when } from "@/components/shell";
import { useConfirm } from "@/components/dialog";
import { api, uploadKitFile, type ApiError } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { follow, type Job, type Pending } from "@/lib/jobs";
import { euro, jobActions, PLAN_STEPS, type KitJob } from "@/lib/kits";

const TONE: Record<string, string> = {
  queued: "bg-slate-100",
  running: "bg-sky-100 text-sky-900",
  waiting: "bg-amber-100 text-amber-900",
  done: "bg-emerald-100 text-emerald-900",
  failed: "bg-red-100 text-red-900",
  cancelled: "bg-slate-100 text-slate-500",
  draft: "bg-slate-100",
  approved: "bg-emerald-100 text-emerald-900",
  blocked: "bg-red-100 text-red-900",
  ok: "bg-emerald-100 text-emerald-900",
  pending: "bg-slate-100",
  changed: "bg-amber-100 text-amber-900",
  withdrawn: "bg-red-100 text-red-900",
  gone: "bg-slate-100 text-slate-500",
};

/** A state as a small badge, in the words of `kits.states`. */
export function State({ value }: { value: string }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-xs ${TONE[value] ?? "bg-slate-100"}`}>
      {t(`kits.states.${value}` as MessageKey)}
    </span>
  );
}

/**
 * One job of the course factory with what a person can do with it now: cancel, go on past the cost
 * cap, approve the step it waits at or send it back, start its step again (a design also from an
 * earlier step). The portal's workers do the work; this only moves the job's row.
 */
export function JobCard({
  job,
  write,
  busy,
  act,
  topic = false,
}: {
  job: KitJob;
  write: boolean;
  busy: boolean;
  act: (fn: () => Promise<unknown>) => Promise<unknown>;
  topic?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ask = useConfirm();
  const can = jobActions(job);
  const run = (path: string, body: object = {}) => void act(() => api(`/kits/jobs/${job.id}/${path}`, body));
  function form(path: string, read: (f: FormData) => object) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      run(path, read(new FormData(e.currentTarget)));
    };
  }
  const about = job.blockKey ?? job.projectKey;
  return (
    <li className={`${card} text-sm`}>
      {ask.element}
      <button
        type="button"
        className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2 text-left"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {topic && (
          <Link className="font-semibold underline" href={`/kits/${job.topicId}`} onClick={(e) => e.stopPropagation()}>
            {job.topicTitle}
          </Link>
        )}
        <span className="font-medium">
          {t(`kits.jobKinds.${job.kind}` as MessageKey)}
          {about && ` · ${about}`}
        </span>
        <State value={job.status} />
        {job.stage && <span className="text-slate-500">{t("kits.job.stage", { stage: job.stage })}</span>}
        {job.waitReason && <span className="text-amber-800">{t(`kits.job.waits.${job.waitReason}`)}</span>}
        {job.stuck && <span className="text-red-800">{t("kits.job.stuck")}</span>}
        <span className="tabular-nums text-slate-600">
          {euro(job.costEur)} / {euro(job.costCap)}
        </span>
        <span className="text-slate-500">{when(job.createdAt)}</span>
      </button>
      {job.error && (
        <p className="px-4 pb-2 text-amber-800">
          {t("kits.job.error", { error: job.error, attempts: job.attempts, max: job.maxAttempts })}
          {job.retryAt && ` · ${t("kits.job.retryAt", { at: when(job.retryAt) })}`}
        </p>
      )}
      {open && jobDetails(job)}
      {write &&
        (can.cancel || can.resume || can.approve || can.retry || can.restartFrom) &&
        jobActionControls({ can, busy, run, form, job, ask, act })}
    </li>
  );
}

const ORIGINS = ["licensed_analysis", "own", "licensed_permanent"] as const;

function jobActionControls({
  can,
  busy,
  run,
  form,
  job,
  ask,
  act,
}: {
  can: ReturnType<typeof jobActions>;
  busy: boolean;
  run: (path: string, body?: object) => undefined;
  form: (path: string, read: (f: FormData) => object) => (e: FormEvent<HTMLFormElement>) => void;
  job: KitJob;
  ask: ReturnType<typeof useConfirm>;
  act: (fn: () => Promise<unknown>) => Promise<unknown>;
}) {
  return (
    <div className="flex flex-wrap items-end gap-2 border-t border-slate-100 px-4 py-2">
      {can.approve && (
        <button type="button" className={button} disabled={busy} onClick={() => run("approve")}>
          {t("kits.job.approve")}
        </button>
      )}
      {can.sendBack && (
        <form
          className="flex items-end gap-2"
          onSubmit={form("return", (f) => ({ feedback: String(f.get("feedback")) }))}
        >
          <input
            className={`${field} w-72`}
            name="feedback"
            required
            maxLength={4000}
            placeholder={t("kits.job.feedback")}
            aria-label={t("kits.job.feedback")}
          />
          <button className={quiet} disabled={busy}>
            {t("kits.job.sendBack")}
          </button>
        </form>
      )}
      {can.resume && (
        <form
          className="flex items-end gap-2"
          onSubmit={form("resume", (f) => ({ costCap: Number(f.get("costCap")) }))}
        >
          <label className="grid gap-1">
            {t("kits.costCap")}
            <input
              className={`${field} w-24`}
              name="costCap"
              type="number"
              step={0.1}
              min={0.1}
              max={50}
              required
              defaultValue={Math.min(50, job.costCap * 2).toFixed(2)}
            />
          </label>
          <button className={button} disabled={busy}>
            {t("kits.job.resume")}
          </button>
        </form>
      )}
      {(can.retry || can.restartFrom) && (
        <form
          className="flex items-end gap-2"
          onSubmit={form("retry", (f) => (f.get("stage") ? { stage: String(f.get("stage")) } : {}))}
        >
          {can.restartFrom && (
            <select
              className={field}
              name="stage"
              aria-label={t("kits.job.fromStep")}
              defaultValue=""
              required={!can.retry}
            >
              <option value="">{t(can.retry ? "kits.job.sameStep" : "kits.job.fromStep")}</option>
              {PLAN_STEPS.map((s) => (
                <option key={s} value={s}>
                  {t("kits.job.from", { step: s })}
                </option>
              ))}
            </select>
          )}
          <button className={quiet} disabled={busy}>
            {t("kits.job.retry")}
          </button>
        </form>
      )}
      {can.cancel && job.kind !== "order" && (
        <button type="button" className={quiet} disabled={busy} onClick={() => run("cancel")}>
          {t("kits.job.cancel")}
        </button>
      )}
      {can.cancel && job.kind === "order" && (
        <button
          type="button"
          className={quiet}
          disabled={busy}
          onClick={() =>
            void ask
              .confirm({
                title: t("kits.job.cancelOrder"),
                body: t("kits.job.cancelOrderConfirm"),
                confirmLabel: t("kits.job.cancelOrder"),
                danger: true,
              })
              .then((ok) => {
                if (!ok) return;
                // The portal cancels the order (refund, notice); follow it while it does.
                void act(async () => {
                  const r = await api<{ cancel: Job | Pending }>(`/kits/jobs/${job.id}/cancel`, { confirm: true });
                  await follow(r.cancel);
                });
              })
          }
        >
          {t("kits.job.cancelOrder")}
        </button>
      )}
    </div>
  );
}

function jobDetails(job: KitJob) {
  return (
    <div className="space-y-2 border-t border-slate-100 px-4 py-3">
      {Object.keys(job.models).length > 0 && (
        <ul className="flex flex-wrap gap-x-4 text-xs text-slate-600">
          {Object.entries(job.models).map(([task, m]) => (
            <li key={task}>
              {task}: {m.provider} {m.model} · {m.calls}× · {euro(m.costEur)}
            </li>
          ))}
        </ul>
      )}
      {job.output && (
        <details>
          <summary className="cursor-pointer font-medium">{t("kits.job.output", { stage: job.output.stage })}</summary>
          <pre className="mt-1 max-h-80 overflow-auto rounded bg-slate-50 p-2 text-xs">
            {JSON.stringify(job.output.data, null, 2)}
          </pre>
        </details>
      )}
      {job.log.length > 0 && (
        <ol className="max-h-60 space-y-0.5 overflow-auto text-xs text-slate-600">
          {job.log.map((l, i) => (
            <li key={i}>
              {when(l.at)} · {l.stage} · {l.note}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * The platform's own files for the register (portal ADR 0404): one file or many, with what they are
 * (analysis only by default; keeping the text takes the ticked confirmation, a licence for keeping
 * its proof). Each goes to the portal as a platform job, which reads, checks and seals it and deletes
 * the file. Given to a topic, or a new version of an entry.
 */
export function KitFileUpload({
  topicId,
  replaces,
  onDone,
}: {
  topicId?: string;
  replaces?: string;
  onDone: () => void;
}) {
  const [origin, setOrigin] = useState<(typeof ORIGINS)[number]>("licensed_analysis");
  const [confirmed, setConfirmed] = useState(false);
  const [proof, setProof] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [done, setDone] = useState<{ name: string; ok: boolean; note: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const declaration = t("kits.files.declaration");
  const keeps = origin !== "licensed_analysis";
  const ready =
    files.length > 0 && (!keeps || confirmed) && (origin !== "licensed_permanent" || proof.trim().length > 0);

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    const out: typeof done = [];
    for (const file of replaces ? files.slice(0, 1) : files) {
      try {
        const { job } = await uploadKitFile(file, {
          origin,
          confirmed: keeps && confirmed,
          ...(keeps ? { declaration } : {}),
          ...(origin === "licensed_permanent" ? { licenceProof: proof.trim() } : {}),
          topicId,
          replaces,
        });
        const result = await follow<{ chars: number; instructionsSuspected: boolean }>(job as Job | Pending);
        out.push({
          name: file.name,
          ok: true,
          note: t(result.instructionsSuspected ? "kits.files.readSuspected" : "kits.files.read", {
            chars: result.chars,
          }),
        });
      } catch (err) {
        const e = err as ApiError;
        out.push({ name: file.name, ok: false, note: e.detail ?? e.code ?? "error" });
      }
      setDone([...out]);
    }
    setBusy(false);
    setFiles([]);
    onDone();
  }

  return (
    <form className="space-y-2 text-sm" onSubmit={(e) => void send(e)}>
      <p className="text-xs text-slate-500">{t("kits.files.notice")}</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1">
          {t("kits.files.files")}
          <input
            className={field}
            type="file"
            multiple={!replaces}
            onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
          />
        </label>
        <label className="grid gap-1">
          {t("kits.files.what")}
          <select
            className={field}
            value={origin}
            onChange={(e) => setOrigin(e.target.value as (typeof ORIGINS)[number])}
          >
            {ORIGINS.map((o) => (
              <option key={o} value={o}>
                {t(`kits.files.origins.${o}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
        {origin === "licensed_permanent" && (
          <label className="grid gap-1">
            {t("kits.files.proof")}
            <input
              className={`${field} w-72`}
              value={proof}
              maxLength={2000}
              onChange={(e) => setProof(e.target.value)}
            />
          </label>
        )}
        <button className={quiet} disabled={busy || !ready}>
          {busy
            ? t("kits.files.sending")
            : replaces
              ? t("kits.files.newVersion")
              : t("kits.files.upload", { count: files.length })}
        </button>
      </div>
      <p className="text-xs text-slate-500">{t(`kits.files.hints.${origin}` as MessageKey)}</p>
      {keeps && (
        <label className="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          <span>{declaration}</span>
        </label>
      )}
      {done.length > 0 && (
        <ul className="space-y-0.5 text-xs">
          {done.map((d, i) => (
            <li key={i} className={d.ok ? "text-emerald-800" : "text-red-700"}>
              {d.name}: {d.note}
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
