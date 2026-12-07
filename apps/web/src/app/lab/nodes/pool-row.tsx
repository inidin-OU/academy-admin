"use client";

import { number } from "@/components/shell";
import { SummaryRow } from "@/components/parts";
import { t } from "@/lib/i18n";

/* A pool's line on Lab → Nodes: its nodes, sessions, images and this month's use. */

type Pool = { id: string; name: string } | null;
export interface PoolStats {
  pool: Pool;
  nodes: number;
  nodesUp: number;
  sessionsNow: number;
  learningHours: number;
  peakSessions: number;
  refusedStarts: number;
  startWaitSeconds: number | null;
  memUsedPct: number | null;
  /** Images its active nodes run, each once (lab_node_images). */
  images: number;
}

export function PoolRow({ p, name }: { p: PoolStats; name: string }) {
  return (
    <SummaryRow
      title={name}
      meta={
        <>
          {t("lab.poolLine", {
            up: p.nodesUp,
            nodes: p.nodes,
            sessions: p.sessionsNow,
            images: p.images,
            hours: number.format(p.learningHours),
            peak: p.peakSessions,
            refused: p.refusedStarts,
          })}
          {p.startWaitSeconds !== null && ` · ${t("lab.wait", { seconds: p.startWaitSeconds })}`}
        </>
      }
    />
  );
}
