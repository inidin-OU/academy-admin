"use client";

/**
 * The server page's tab Post-quantum (ADR 0035): for every connection our components make or accept, whether it
 * uses the post-quantum key exchange. On top the counts, then the sections Internal, External and Incoming, each
 * folded with its counts; a section with a warning opens by itself. Read only, with its own data.
 */
import { useCallback } from "react";
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { Alert, card, useData, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { PQ_TONE, sectionRows, sectionsOf, type PqOverview, type PqRow, type PqStatus } from "./pq-model";

/** The tab's body: loads its own data. */
export function PostQuantum() {
  const load = useCallback(() => api<PqOverview>("/server/post-quantum"), []);
  const { data, error } = useData(load);
  return (
    <section className="space-y-3">
      <More text={t("serverPq.intro")} className="text-sm text-slate-600" />
      <Alert text={error} />
      {data?.portal === "portal_outdated" && (
        <p className="rounded bg-slate-50 p-2 text-sm text-slate-700">{t("serverPq.portalOutdated")}</p>
      )}
      {data && <Summary data={data} />}
      {data && data.rows.length === 0 && <p className="text-sm text-slate-500">{t("serverPq.none")}</p>}
      {data &&
        sectionsOf(data.rows).map((section) => {
          const rows = sectionRows(data.rows, section);
          const warnings = rows.filter((r) => r.status === "warning").length;
          return (
            <Fold
              key={section}
              id={section}
              card
              tone={warnings ? "warn" : "default"}
              defaultOpen={warnings > 0}
              title={t(`serverPq.sections.${section}` as MessageKey)}
              meta={t("serverPq.sectionMeta", { count: rows.length, warnings })}
            >
              <p className="mb-2 text-xs text-slate-500">{t(`serverPq.sectionHints.${section}` as MessageKey)}</p>
              <ul className="divide-y divide-slate-100 text-sm">
                {rows.map((r) => (
                  <Row key={`${r.component}|${r.peer}`} row={r} />
                ))}
              </ul>
            </Fold>
          );
        })}
    </section>
  );
}

/** The counts on top: how many connections use it, need catching up, or are unknown, and when last checked. */
function Summary({ data }: { data: PqOverview }) {
  return (
    <div className={`${card} flex flex-wrap items-center gap-2 px-4 py-3 text-sm`}>
      {(["pq", "warning", "unknown"] as const).map((s) => (
        <Chip key={s} status={s} text={t(`serverPq.summary.${s}` as MessageKey, { count: data.summary[s] })} />
      ))}
      <span className="text-xs text-slate-500">
        {data.checkedAt ? t("serverPq.checked", { at: when(data.checkedAt) }) : t("serverPq.notChecked")}
      </span>
    </div>
  );
}

function Chip({ status, text }: { status: PqStatus; text: string }) {
  const tone = PQ_TONE[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium ${tone.band} ${tone.text}`}
    >
      <span className={`size-2 rounded-full ${tone.dot}`} aria-hidden />
      {text}
    </span>
  );
}

/** One connection: its chip, who connects to whom, the group, why, and when last seen. */
function Row({ row }: { row: PqRow }) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
      <Chip status={row.status} text={t(`serverPq.status.${row.status}` as MessageKey)} />
      <span className="font-medium">{row.peer}</span>
      {row.component && <span className="text-slate-600">{componentName(row.component)}</span>}
      {row.group && <span className="font-mono text-xs text-slate-500">{row.group}</span>}
      {row.lastSeen && (
        <span className="text-xs text-slate-400">{t("serverPq.lastSeen", { at: when(row.lastSeen) })}</span>
      )}
      <p className="w-full text-xs text-slate-600">
        {t(`serverPq.reasons.${row.reason}` as MessageKey, { group: row.group ?? "", detail: row.detail ?? "" })}
        {row.browsers && ` ${t("serverPq.browsers")}`}
      </p>
    </li>
  );
}

/** A component's name in words where the tab knows it ("api", "edge"), else as recorded ("lab-node:…"). */
function componentName(component: string): string {
  return component
    .split(", ")
    .map((c) => {
      const known = t(`serverPq.components.${c.replace(/-/g, "_")}` as MessageKey);
      return known.startsWith("serverPq.") ? c : known;
    })
    .join(", ");
}
