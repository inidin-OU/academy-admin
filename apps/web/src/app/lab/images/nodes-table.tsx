"use client";

import { useState } from "react";
import { field, number, quiet, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import type { HeldState, HeldVersion, Image, ImageNode, LabNode, NodeState } from "./types";

type Act = (fn: () => Promise<unknown>) => Promise<unknown>;

const TONES: Record<NodeState, string> = {
  active: "bg-emerald-50 text-emerald-800",
  building: "bg-sky-50 text-sky-900",
  waiting: "bg-sky-50 text-sky-900",
  failed: "bg-amber-100 text-amber-900",
  removing: "bg-slate-100",
};
const HELD_TONES: Record<HeldState, string> = {
  built: "bg-emerald-50 text-emerald-800",
  building: "bg-sky-50 text-sky-900",
  waiting: "bg-sky-50 text-sky-900",
  failed: "bg-amber-100 text-amber-900",
};

/** Every node: the version it is to have (or none), what it runs, its last build and its log. */
export function NodesTable({
  image: i,
  nodes,
  write,
  busy,
  act,
}: {
  image: Image;
  nodes: LabNode[];
  write: boolean;
  busy: boolean;
  act: Act;
}) {
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium text-slate-900">{t("labImages.nodes")}</h3>
      {nodes.length === 0 && <p className="text-sm text-slate-500">{t("labImages.noNodes")}</p>}
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
        {nodes.map((n) => (
          <NodeLine
            key={n.id}
            image={i}
            node={n}
            row={i.nodes.find((r) => r.nodeId === n.id)}
            write={write}
            busy={busy}
            act={act}
          />
        ))}
      </ul>
    </div>
  );
}

/** One node of an image: its version choice, its state, what it runs, Build again, and the last build. */
function NodeLine({
  image: i,
  node: n,
  row,
  write,
  busy,
  act,
}: {
  image: Image;
  node: LabNode;
  row: ImageNode | undefined;
  write: boolean;
  busy: boolean;
  act: Act;
}) {
  const choose = (value: string) =>
    void act(() =>
      api(`/lab/images/${i.id}/nodes/${n.id}`, undefined, "PUT", { version: value ? Number(value) : null }),
    );
  return (
    <li className="space-y-1 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-32 font-medium">{n.name}</span>
        <select
          className={field}
          aria-label={t("labImages.versionFor", { node: n.name })}
          value={row?.wanted ?? ""}
          disabled={!write || busy}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">{t("labImages.notOnNode")}</option>
          {i.versions.map((v) => (
            <option key={v.number} value={v.number}>
              v{v.number}
            </option>
          ))}
        </select>
        {row && <NodeStatus row={row} />}
        {row && row.wanted !== null && row.state !== "building" && (
          <button
            type="button"
            className={quiet}
            disabled={!write || busy}
            onClick={() => void act(() => api(`/lab/images/${i.id}/nodes/${n.id}/rebuild`, {}))}
          >
            {t("labImages.rebuild")}
          </button>
        )}
      </div>
      {row?.lastBuild && <LastBuild b={row.lastBuild} />}
      {row?.held && row.held.length > 0 && (
        <Held image={i} node={n} held={row.held} write={write} busy={busy} act={act} />
      )}
    </li>
  );
}

function NodeStatus({ row }: { row: ImageNode }) {
  return (
    <>
      <span className={`rounded px-1.5 py-0.5 text-xs ${TONES[row.state]}`}>
        {t(`labImages.states.${row.state}` as MessageKey)}
      </span>
      {row.outdated && <span className="text-xs text-amber-800">{t("labImages.outdated")}</span>}
      {row.active !== null && (
        <span className="text-xs text-slate-500">
          {t("labImages.runs", {
            v: row.active,
            at: row.builtAt ? when(row.builtAt) : "—",
            size: row.sizeMb === null ? "—" : number.format(row.sizeMb),
          })}
        </span>
      )}
    </>
  );
}

function LastBuild({ b }: { b: NonNullable<ImageNode["lastBuild"]> }) {
  const v = b.number ?? "—";
  const summary = b.finishedAt
    ? t(b.ok ? "labImages.lastOk" : "labImages.lastFailed", { v, at: when(b.finishedAt) })
    : t("labImages.lastRunning", { v, at: when(b.startedAt) });
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-slate-600">{summary}</summary>
      <pre className="mt-1 max-h-64 overflow-auto rounded bg-slate-50 p-2 font-mono whitespace-pre-wrap">
        {b.log || t("labImages.noLog")}
      </pre>
    </details>
  );
}

/**
 * The older versions the node keeps for running courses (ADR 0014): the portal holds them while a course
 * still builds on them. A failed build is not tried again by itself: Build again drops it so the node builds it anew.
 */
function Held({
  image: i,
  node: n,
  held,
  write,
  busy,
  act,
}: {
  image: Image;
  node: LabNode;
  held: HeldVersion[];
  write: boolean;
  busy: boolean;
  act: Act;
}) {
  return (
    <div className="space-y-1 border-l-2 border-slate-100 pl-2 text-xs">
      <p className="font-medium text-slate-700">{t("labImages.held.title")}</p>
      <p className="text-slate-500">{t("labImages.held.hint")}</p>
      <ul className="space-y-1">
        {held.map((h) => (
          <li key={h.number} className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">v{h.number}</span>
              <span className={`rounded px-1.5 py-0.5 ${HELD_TONES[h.state]}`}>
                {t(`labImages.held.states.${h.state}` as MessageKey)}
              </span>
              <span className="text-slate-500">
                {h.state === "built"
                  ? t("labImages.held.built", {
                      at: h.builtAt ? when(h.builtAt) : "—",
                      size: h.sizeMb === null ? "—" : number.format(h.sizeMb),
                    })
                  : h.finishedAt
                    ? t("labImages.held.ended", { at: when(h.finishedAt) })
                    : t("labImages.held.since", { at: when(h.startedAt) })}
              </span>
              {h.state === "failed" && (
                <button
                  type="button"
                  className={quiet}
                  disabled={!write || busy}
                  onClick={() => void act(() => api(`/lab/images/${i.id}/nodes/${n.id}/held/${h.number}/retry`, {}))}
                >
                  {t("labImages.rebuild")}
                </button>
              )}
            </div>
            {h.state === "failed" && (
              <details>
                <summary className="cursor-pointer text-slate-600">{t("labImages.held.log")}</summary>
                <pre className="mt-1 max-h-64 overflow-auto rounded bg-slate-50 p-2 font-mono whitespace-pre-wrap">
                  {h.log || t("labImages.noLog")}
                </pre>
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ProxyRow({ node, write, busy, act }: { node: LabNode; write: boolean; busy: boolean; act: Act }) {
  const [value, setValue] = useState(node.buildProxy ?? "");
  return (
    <li className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
      <span className="min-w-32 font-medium">{node.name}</span>
      <input
        className={`${field} min-w-64 flex-1`}
        aria-label={t("labImages.proxies.for", { node: node.name })}
        placeholder={t("labImages.proxies.direct")}
        value={value}
        disabled={!write}
        onChange={(e) => setValue(e.target.value)}
      />
      <button
        type="button"
        className={quiet}
        disabled={!write || busy || value === (node.buildProxy ?? "")}
        onClick={() =>
          void act(() => api(`/lab/nodes/${node.id}/build-proxy`, undefined, "PUT", { proxy: value || null }))
        }
      >
        {t("labImages.proxies.save")}
      </button>
    </li>
  );
}
