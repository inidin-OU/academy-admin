"use client";

/** A project template of the course, opened for its milestones. */
import { useState } from "react";
import { button, card, when } from "@/components/shell";
import { State } from "@/components/kits";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { type KitAct as Act } from "@/lib/kits";
import type { Topic } from "./model";

interface ProjectView {
  status: string;
  summary: string;
  spec: string;
  gaps: string[];
  approvedAt: string | null;
  milestoneList: {
    key: string;
    title: string;
    goal: string;
    competencies: string[];
    tests: unknown[];
    lesson: unknown;
  }[];
  compositions: { id: string; number: number; status: string; createdAt: string }[];
}

/** A project template: its milestones and what it lacks; reviewers approve it. */
export function ProjectRow({
  topicId,
  project,
  decide,
  busy,
  act,
}: {
  topicId: string;
  project: Topic["projects"][number];
  decide: boolean;
  busy: boolean;
  act: Act;
}) {
  const [view, setView] = useState<ProjectView | null>(null);
  const open = () =>
    view
      ? setView(null)
      : void api<{ project: ProjectView }>(`/kits/${topicId}/projects/${project.key}`).then(
          (r) => setView(r.project),
          () => undefined,
        );
  return (
    <li className={`${card} px-4 py-2 text-sm`}>
      <button
        type="button"
        className="flex flex-wrap items-baseline gap-x-3 text-left"
        aria-expanded={!!view}
        onClick={open}
      >
        <span className="font-medium">{project.title}</span>
        <span className="font-mono text-xs text-slate-500">{project.key}</span>
        <State value={project.status} />
        <span className="text-slate-500">
          {t("kits.projects.milestones", { count: project.milestones })} · {when(project.updatedAt)}
        </span>
      </button>
      {view && (
        <div className="mt-2 space-y-2">
          <p className="text-slate-700">{view.summary}</p>
          {view.gaps.length > 0 && (
            <p className="text-amber-800">
              {view.gaps.map((g) => t(`kits.projectGaps.${g}` as MessageKey)).join(", ")}
            </p>
          )}
          <ol className="list-decimal space-y-0.5 pl-5">
            {view.milestoneList.map((m) => (
              <li key={m.key}>
                {m.title}{" "}
                <span className="text-slate-500">
                  · {t("kits.projects.tests", { count: m.tests.length })}
                  {m.lesson ? ` · ${t("kits.projects.lesson")}` : ""}
                  {m.competencies.length > 0 && ` · ${m.competencies.join(", ")}`}
                </span>
              </li>
            ))}
          </ol>
          {view.compositions.length > 0 && (
            <p className="text-slate-500">
              {t("kits.projects.compositions", {
                list: view.compositions
                  .map((c) => `#${c.number} (${t(`kits.states.${c.status}` as MessageKey)})`)
                  .join(", "),
              })}
            </p>
          )}
          {decide && view.status === "draft" && (
            <button
              type="button"
              className={button}
              disabled={busy || view.gaps.length > 0}
              onClick={() =>
                void act(() => api(`/kits/${topicId}/projects/${project.key}/approve`, {})).then(() => setView(null))
              }
            >
              {t("kits.projects.approve")}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
