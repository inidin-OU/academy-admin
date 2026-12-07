/** A course of the factory as the page reads it, how a block's state reads, and a tab's own data. */
import { useCallback, useEffect, useState } from "react";
import { t, type MessageKey } from "@/lib/i18n";
import { type BlockState, type KitAct as Act, type OverviewBlock } from "@/lib/kits";
import { stageText } from "./status-band";
import type { TopicLabEnvironment } from "./lab-environment";

export interface Version {
  id: string;
  contentVersion: number;
  runtimeVersion: string | null;
  language: string;
  variant: string;
  status: string;
  gaps: string[];
  usedBy: number;
  createdAt: string;
}
export interface Block {
  id: string;
  key: string;
  title: string;
  minutes: number;
  brief: string;
  competencies: { key: string; role: string }[];
  versions: Version[];
}
export interface Topic {
  id: string;
  key: string;
  title: string;
  description: string;
  language: string;
  labLanguage: string | null;
  runtimeVersion: string | null;
  targetLanguage: string | null;
  cefr: string | null;
  archivedAt: string | null;
  sourcesOnly: boolean;
  workPath: string;
  labEnvironment: TopicLabEnvironment | null;
  plan: {
    goal: string;
    audience: string;
    targetLevel: string;
    hours: number;
    plannedAt: string;
    didactics?: { environment?: { base: string; blocks: string[]; why: string } };
  } | null;
  blockList: Block[];
  modules: { key: string; title: string; goal: string; blocks: string[] }[];
  projects: { key: string; title: string; status: string; milestones: number; updatedAt: string }[];
}
export interface Sources {
  given: {
    sourceId: string;
    url: string;
    title: string | null;
    scope: string;
    status: string;
    pages: number;
    addedAt: string;
  }[];
  sourcesOnly: boolean;
  scoutedAt: string | null;
  sources: {
    id: string;
    url: string;
    title: string | null;
    license: string;
    use: string;
    status: string;
    approval: string | null;
    basis: string | null;
    statements?: number;
  }[];
  catalog: {
    id: string;
    title: string;
    moduleTitle: string | null;
    basis: { claimKey: string; basis: string; status: string }[];
  }[];
}
export interface Translations {
  language: string;
  deepl: boolean;
  via: string;
  translatable: number;
  languages: {
    language: string;
    blocks: Record<"current" | "draft" | "stale" | "missing", number>;
    texts: Record<"current" | "stale" | "missing", number>;
    estimate: { chars: number; eur: number };
    running: boolean;
  }[];
}
export interface Research {
  id: string;
  stage: string;
  question: string;
  answer: string | null;
  sources: { url: string; title: string | null; register: string | null }[];
  pruned: boolean;
  createdAt: string;
}

export const TONE: Record<BlockState, string> = {
  approved: "text-emerald-700",
  waitsApproval: "text-emerald-700",
  needsLook: "text-amber-700",
  blocked: "text-red-700",
  working: "text-sky-700",
  inLine: "text-slate-500",
  retrying: "text-amber-700",
  stopped: "text-amber-700",
  atStep: "text-amber-700",
  failed: "text-red-700",
  notStarted: "text-slate-400",
};
export const MARK: Record<BlockState, string> = {
  approved: "✓",
  waitsApproval: "●",
  needsLook: "!",
  blocked: "✕",
  working: "↻",
  inLine: "○",
  retrying: "↻",
  stopped: "Ⅱ",
  atStep: "?",
  failed: "✕",
  notStarted: "○",
};

// A block has 9 stages, as the API's BLOCK_STAGES (portal ADR 0505: with the check list and the units check).
export function stateText(b: OverviewBlock, paused = false): string {
  if (b.state === "working")
    return b.step
      ? t("kits.course.states.working", { stage: stageText(b.stage), step: b.step, steps: 9 })
      : t("kits.course.states.workingNoStep", { stage: stageText(b.stage) });
  if (b.state === "inLine" && paused) return t("kits.course.states.paused");
  if (b.state === "inLine")
    return b.position
      ? t("kits.course.states.inLine", { position: b.position })
      : t("kits.course.states.inLineNoPosition");
  return t(`kits.course.states.${b.state}` as MessageKey);
}

/** A tab's own data, loaded when it opens and again after each action in it. */
export function useTabData<T>(load: () => Promise<T>, act: Act) {
  const [data, setData] = useState<T | null>(null);
  const reload = useCallback(() => load().then(setData, () => setData(null)), [load]);
  useEffect(() => {
    void reload();
  }, [reload]);
  const run = (fn: () => Promise<unknown>) => void act(fn).then(reload);
  return { data, run, reload };
}
