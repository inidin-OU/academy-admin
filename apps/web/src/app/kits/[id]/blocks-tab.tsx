"use client";

/** The blocks tab: the course's blocks in order, each opened for its state, version and actions. */
import { useState } from "react";
import { button, card, field, quiet } from "@/components/shell";
import { ModuleReader } from "@/components/kit-module-reader";
import { Fold } from "@/components/fold";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { euro, type KitAct as Act, type Overview, type OverviewBlock } from "@/lib/kits";
import { VersionDialog, type OpenVersion } from "./version-detail";
import { MARK, stateText, TONE } from "./model";

/** The blocks in the course's order: one line each, opened for what it is, its version and what can be done. */
export function BlocksTab({
  topicId,
  o,
  write,
  decide,
  busy,
  act,
}: {
  topicId: string;
  o: Overview;
  write: boolean;
  decide: boolean;
  busy: boolean;
  act: Act;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [note, setNote] = useState<{ module: string; text: string } | null>(null);
  const [version, setVersion] = useState<OpenVersion | null>(null);
  if (o.total === 0) return <p className="text-sm text-slate-500">{t("kits.structure.none")}</p>;
  return (
    <div className="space-y-4">
      <VersionDialog
        block={version}
        onClose={() => setVersion(null)}
        write={write}
        decide={decide}
        busy={busy}
        act={act}
      />
      <p className="text-xs text-slate-500">
        {t("kits.course.costSplit", {
          modules: euro(o.modules.reduce((sum, m) => sum + m.cost, 0)),
          course: euro(o.courseWideCost),
          total: euro(o.spent),
        })}
      </p>
      {o.modules.map((m) => (
        <Fold
          key={m.key || "other"}
          id={m.key ? `module-${m.key}` : undefined}
          open={m.ready < m.blocks.length}
          title={m.key ? t("kits.course.module", { number: m.number, title: m.title }) : t("kits.course.moduleOther")}
          meta={`${t("kits.course.moduleReady", { ready: m.ready, total: m.blocks.length })} · ${t("kits.course.moduleCost", { cost: euro(m.cost) })}`}
          aside={
            <span className="flex gap-2">
              {write && m.key && m.ready < m.blocks.length && !o.pausedAt && (
                <button
                  type="button"
                  className={quiet}
                  title={t("kits.finish.hint")}
                  disabled={busy}
                  onClick={() =>
                    void act(() =>
                      api<{ done: Record<string, number> }>(`/kits/${topicId}/modules/${m.key}/finish`, {}).then((r) =>
                        setNote({ module: m.key, text: t("kits.finish.done", r.done) }),
                      ),
                    )
                  }
                >
                  {t("kits.finish.button")}
                </button>
              )}
              {m.blocks.some((b) => b.versionId) && (
                <button type="button" className={quiet} onClick={() => setReading(reading === m.key ? null : m.key)}>
                  {reading === m.key ? t("kits.finish.close") : t("kits.finish.read")}
                </button>
              )}
            </span>
          }
        >
          {note?.module === m.key && (
            <p role="status" className="text-xs text-emerald-800">
              {note.text}
            </p>
          )}
          {reading === m.key && (
            <ModuleReader
              blocks={m.blocks.map((b) => ({ number: b.number, title: b.title, versionId: b.versionId }))}
            />
          )}
          <ul className={`${card} divide-y divide-slate-100`}>
            {m.blocks.map((b) => (
              <li key={b.key} className="text-sm">
                <button
                  type="button"
                  className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-slate-50"
                  aria-expanded={open === b.key}
                  onClick={() => setOpen(open === b.key ? null : b.key)}
                >
                  <span className={`w-4 text-center ${TONE[b.state]}`} aria-hidden="true">
                    {MARK[b.state]}
                  </span>
                  <span className="tabular-nums text-slate-400">{b.number}</span>
                  <span className="flex-1">{b.title}</span>
                  <span className={`text-xs ${TONE[b.state]}`}>{stateText(b, Boolean(o.pausedAt))}</span>
                  <span className="w-16 text-right text-xs tabular-nums text-slate-400">
                    {b.cost > 0 ? euro(b.cost) : ""}
                  </span>
                </button>
                {open === b.key && (
                  <BlockDetail
                    topicId={topicId}
                    block={b}
                    budgetUsed={o.todo.budgetUsed}
                    write={write}
                    busy={busy}
                    act={act}
                    onVersion={(versionId) => setVersion({ number: b.number, title: b.title, versionId })}
                  />
                )}
              </li>
            ))}
          </ul>
        </Fold>
      ))}
    </div>
  );
}

/** One block opened: what its state means, the way to its version (in a dialog), and the actions that make sense now. */
function BlockDetail({
  topicId,
  block,
  budgetUsed,
  write,
  busy,
  act,
  onVersion,
}: {
  topicId: string;
  block: OverviewBlock;
  budgetUsed: boolean;
  write: boolean;
  busy: boolean;
  act: Act;
  onVersion: (versionId: string) => void;
}) {
  const canWrite =
    write && ["approved", "waitsApproval", "needsLook", "blocked", "failed", "notStarted"].includes(block.state);
  const versionId = block.versionId;
  return (
    <div className="space-y-2 bg-slate-50 px-4 py-3">
      <p className="text-xs text-slate-600">{t(`kits.course.explain.${block.state}` as MessageKey)}</p>
      {block.error && <p className="text-xs text-red-700">{block.error.split("\n")[0]!.slice(0, 300)}</p>}
      {block.state === "needsLook" && (
        <p className="text-xs text-amber-800">{block.gaps.map((g) => t(`kits.gaps.${g}` as MessageKey)).join(", ")}</p>
      )}
      {block.state === "stopped" && write && (
        <GoOn topicId={topicId} block={block} budgetUsed={budgetUsed} busy={busy} act={act} />
      )}
      {versionId && (
        <button type="button" className={quiet} onClick={() => onVersion(versionId)}>
          {t("kits.version.open")}
        </button>
      )}
      {block.state === "failed" && write && block.jobId && (
        <button
          type="button"
          className={quiet}
          disabled={busy}
          onClick={() => void act(() => api(`/kits/jobs/${block.jobId}/retry`, {}))}
        >
          {t("kits.course.tryAgain")}
        </button>
      )}
      {canWrite && block.state !== "failed" && (
        <div className="space-y-1">
          <button
            type="button"
            className={quiet}
            disabled={busy}
            onClick={() => void act(() => api(`/kits/${topicId}/blocks/${block.key}/jobs`, { kind: "write" }))}
          >
            {t("kits.course.writeAgain")}
          </button>
          <p className="text-xs text-slate-500">{t("kits.course.writeAgainHint")}</p>
        </div>
      )}
    </div>
  );
}

/** One block stopped at a cost limit goes on with more of its own; the course's budget stays as it is. */
function GoOn({
  topicId,
  block,
  budgetUsed,
  busy,
  act,
}: {
  topicId: string;
  block: OverviewBlock;
  budgetUsed: boolean;
  busy: boolean;
  act: Act;
}) {
  const [more, setMore] = useState(3);
  if (budgetUsed) return <p className="text-xs text-amber-800">{t("kits.goOn.budgetUsed")}</p>;
  return (
    <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
      {block.jobSpent !== null && block.jobCap !== null && (
        <p className="text-xs text-amber-900">
          {t("kits.goOn.spent", { spent: euro(block.jobSpent), cap: euro(block.jobCap) })}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs">
          {t("kits.goOn.more")}
          <input
            className={`${field} w-24`}
            type="number"
            min={0.5}
            max={20}
            step={0.5}
            value={more}
            onChange={(e) => setMore(Number(e.target.value))}
          />
        </label>
        <button
          type="button"
          className={button}
          disabled={busy || !(more >= 0.5)}
          onClick={() => void act(() => api(`/kits/${topicId}/blocks/${block.key}/go-on`, { more }))}
        >
          {t("kits.goOn.button")}
        </button>
      </div>
      <p className="text-xs text-amber-900">{t("kits.goOn.hint")}</p>
    </div>
  );
}
