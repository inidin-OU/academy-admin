"use client";

/** The review tab: what waits for a reviewer. */
import { useState } from "react";
import { card } from "@/components/shell";
import { t } from "@/lib/i18n";
import { type KitAct as Act, type Overview } from "@/lib/kits";
import { VersionDialog, type OpenVersion } from "./version-detail";
import { stateText, TONE } from "./model";

/** What waits for a reviewer: the written blocks, each opened in a dialog for its text and checks. */
export function ReviewTab({
  o,
  write,
  decide,
  busy,
  act,
}: {
  o: Overview;
  write: boolean;
  decide: boolean;
  busy: boolean;
  act: Act;
}) {
  const [version, setVersion] = useState<OpenVersion | null>(null);
  const due = o.modules.flatMap((m) => m.blocks).filter((b) => b.state === "waitsApproval" || b.state === "needsLook");
  if (!due.length) return <p className="text-sm text-slate-500">{t("kits.course.nothingToReview")}</p>;
  return (
    <>
      <VersionDialog
        block={version}
        onClose={() => setVersion(null)}
        write={write}
        decide={decide}
        busy={busy}
        act={act}
      />
      <ul className={`${card} divide-y divide-slate-100`}>
        {due.map((b) => (
          <li key={b.key} className="text-sm">
            <button
              type="button"
              className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-slate-50 disabled:cursor-default"
              aria-haspopup="dialog"
              disabled={!b.versionId}
              onClick={() => b.versionId && setVersion({ number: b.number, title: b.title, versionId: b.versionId })}
            >
              <span className="tabular-nums text-slate-400">{b.number}</span>
              <span className="flex-1">{b.title}</span>
              <span className={`text-xs ${TONE[b.state]}`}>{stateText(b)}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
