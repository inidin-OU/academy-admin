"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Alert, button, field, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { FormDialog, useDialog } from "@/components/dialog";
import { Chips, ListToolbar, Rows, SummaryRow } from "@/components/parts";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { follow, type Job, type Pending } from "@/lib/jobs";

interface Milestone {
  key: string;
  title: string;
  passed: boolean | null;
  attempts: number;
}
interface Run {
  id: string;
  projectId: string;
  project: string | null;
  kind: "control" | "agent";
  status: string;
  waitReason: string | null;
  attempts: number;
  costEur: number;
  costCapEur: number;
  milestones: Milestone[];
  log: { at: string; note: string }[];
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}
/** One project's runs (the newest 20, as Reference projects links them with ?project=…), or the newest 50 of all. */
const load = (projectId: string | null) =>
  api<{ playthroughs: Run[] }>(`/lab/playthroughs${projectId ? `?projectId=${projectId}` : ""}`).then(
    (r) => r.playthroughs,
  );
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RUNNING = ["queued", "running", "waiting"];
const FILTERS = ["all", "running", "passed", "failed", "cancelled"] as const;
type Filter = (typeof FILTERS)[number];
const inFilter = (r: Run, f: Filter) => f === "all" || (f === "running" ? RUNNING.includes(r.status) : r.status === f);

/**
 * The newest play-through runs of the course team's reference projects: start one (in a pop-up, with
 * the cost question for an agent run in it), go on past the cost cap, or stop. One row per run; a
 * click shows its milestones and log.
 */
export default function PlaythroughsPage() {
  return (
    <Shell>
      <PlaythroughsBody />
    </Shell>
  );
}

function PlaythroughsBody() {
  const [projectId, setProjectId] = useState<string | null>(null);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("project");
    if (p && UUID.test(p)) setProjectId(p);
  }, []);
  const { data, error, busy, act, reload } = useData(useCallback(() => load(projectId), [projectId]));
  function showAll() {
    setProjectId(null);
    window.history.replaceState(null, "", "/lab/playthroughs");
  }
  const write = useMay("labPlaythroughs");
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const start = useDialog();
  // The projects the list shows, to start another run of; or one named by its id.
  const projects = [...new Map((data ?? []).map((r) => [r.projectId, r.project ?? r.projectId])).entries()];
  const shown = (data ?? []).filter((r) => inFilter(r, filter));

  function resume(e: FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault();
    const costCap = Number(new FormData(e.currentTarget).get("costCap"));
    void act(() => api(`/lab/playthroughs/${id}/resume`, { costCap }));
  }

  return (
    <>
      <Title title={t("lab.ptTitle")} intro={t("lab.ptIntro")} />
      <Alert text={error} />
      {projectId && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          {t("lab.ptOnlyProject", { project: data?.[0]?.project ?? projectId })}
          <button type="button" className={quiet} onClick={showAll}>
            {t("lab.ptAllProjects")}
          </button>
        </p>
      )}
      <ListToolbar
        count={data ? shown.length : undefined}
        filters={
          <Chips
            options={FILTERS.map((k) => ({
              key: k,
              label:
                k === "all"
                  ? t("ui.all")
                  : k === "running"
                    ? t("lab.ptUnderWay")
                    : t(`lab.ptStatuses.${k}` as MessageKey),
              count: (data ?? []).filter((r) => inFilter(r, k)).length,
            }))}
            value={filter}
            onChange={setFilter}
            label={t("lab.ptStatus")}
          />
        }
        add={write && { label: t("lab.ptStart"), onClick: () => start.show(), disabled: busy }}
      />
      {data && (
        <Rows empty={t("lab.ptNone")}>
          {shown.map((r) => (
            <SummaryRow
              key={r.id}
              title={r.project ?? r.projectId}
              selected={open === r.id}
              onOpen={() => setOpen(open === r.id ? null : r.id)}
              badges={
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                  {t(`lab.ptStatuses.${r.status}` as MessageKey)}
                </span>
              }
              meta={
                <>
                  {t(`lab.kinds.${r.kind}` as MessageKey)} ·{" "}
                  <span className="tabular-nums">
                    {t("lab.cost", { cost: r.costEur.toFixed(2), cap: r.costCapEur.toFixed(2) })}
                  </span>
                  {" · "}
                  {t("lab.started", { at: when(r.createdAt) })}
                  {r.finishedAt && ` · ${t("lab.finished", { at: when(r.finishedAt) })}`}
                </>
              }
              aside={
                RUNNING.includes(r.status) && (
                  <>
                    {r.status === "waiting" && (
                      <form className="flex items-end gap-2" onSubmit={(e) => resume(e, r.id)}>
                        <label className="grid gap-1 text-xs">
                          {t("lab.costCap")}
                          <input
                            className={`${field} w-28`}
                            name="costCap"
                            type="number"
                            step={0.1}
                            min={0.1}
                            max={20}
                            required
                            defaultValue={Math.min(20, r.costCapEur * 2).toFixed(2)}
                            disabled={!write}
                          />
                        </label>
                        <button className={button} disabled={!write || busy}>
                          {t("lab.resume")}
                        </button>
                      </form>
                    )}
                    <button
                      type="button"
                      className={quiet}
                      disabled={!write || busy}
                      onClick={() => void act(() => api(`/lab/playthroughs/${r.id}/cancel`, {}))}
                    >
                      {t("lab.stop")}
                    </button>
                  </>
                )
              }
            >
              {(r.waitReason || r.error) && <p className="text-amber-800">{r.error ?? r.waitReason}</p>}
              {open === r.id && (
                <div className="space-y-2 border-t border-slate-100 pt-3">
                  <h3 className="font-semibold">{t("lab.milestones")}</h3>
                  <ul className="space-y-0.5">
                    {r.milestones.map((m) => (
                      <li key={m.key}>
                        {m.title} ·{" "}
                        <span
                          className={
                            m.passed ? "text-emerald-700" : m.passed === false ? "text-amber-800" : "text-slate-500"
                          }
                        >
                          {t(m.passed ? "lab.passed" : m.passed === false ? "lab.notPassed" : "lab.open")}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {r.log.length > 0 && (
                    <ol className="max-h-60 space-y-0.5 overflow-auto text-xs text-slate-600">
                      {r.log.map((l, i) => (
                        <li key={i}>
                          {when(l.at)} · {l.note}
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              )}
            </SummaryRow>
          ))}
        </Rows>
      )}

      {write && (
        <FormDialog
          {...start.props}
          title={t("lab.ptStart")}
          description={t("lab.ptStartHint")}
          submitLabel={t("lab.ptStart")}
          busyLabel={t("lab.ptStarting")}
          onSubmit={async (f) => {
            const kind = String(f.get("kind")) === "agent" ? "agent" : "control";
            const projectId = String(f.get("other") || f.get("project") || "").trim();
            const body = {
              projectId,
              kind,
              ...(kind === "agent" ? { attempts: Number(f.get("attempts")), costCap: Number(f.get("costCap")) } : {}),
            };
            const { job } = await api<{ job: Job | Pending }>("/lab/playthroughs", body);
            try {
              await follow(job);
            } finally {
              await reload();
            }
          }}
        >
          <StartFields projects={projects} />
        </FormDialog>
      )}
    </>
  );
}

/** The start form's fields; an agent run asks its cost question here, with the cap as typed. */
function StartFields({ projects }: { projects: [string, string][] }) {
  const [kind, setKind] = useState<"control" | "agent">("control");
  const [cap, setCap] = useState("2");
  return (
    <>
      {projects.length > 0 && (
        <label className="grid gap-1">
          {t("lab.ptProject")}
          <select className={field} name="project">
            {projects.map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="grid gap-1">
        {projects.length > 0 ? t("lab.ptOther") : t("lab.ptProjectId")}
        <input
          className={`${field} font-mono text-xs`}
          name="other"
          pattern="[0-9a-fA-F-]{36}"
          required={projects.length === 0}
        />
      </label>
      <label className="grid gap-1">
        {t("lab.ptKind")}
        <select
          className={field}
          name="kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as "control" | "agent")}
        >
          <option value="control">{t("lab.kinds.control")}</option>
          <option value="agent">{t("lab.kinds.agent")}</option>
        </select>
      </label>
      {kind === "agent" && (
        <>
          <div className="flex flex-wrap gap-3">
            <label className="grid gap-1">
              {t("lab.ptAttempts")}
              <input
                className={`${field} w-20`}
                name="attempts"
                type="number"
                min={1}
                max={5}
                defaultValue={3}
                required
              />
            </label>
            <label className="grid gap-1">
              {t("lab.ptCostCap")}
              <input
                className={`${field} w-24`}
                name="costCap"
                type="number"
                step={0.1}
                min={0.1}
                max={20}
                value={cap}
                onChange={(e) => setCap(e.target.value)}
                required
              />
            </label>
          </div>
          <label className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
            <input type="checkbox" name="costAgreed" required className="mt-1" />
            <span>{t("lab.ptStartConfirm", { cap: (Number(cap) || 0).toFixed(2) })}</span>
          </label>
        </>
      )}
    </>
  );
}
