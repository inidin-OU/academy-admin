"use client";

/** The overview: what each task uses now. */
import { card, heading } from "@/components/shell";
import { type Purpose, type Routes, type SetupView, type TaskEfforts, taskUse, type TaskUse } from "@/lib/ai";
import { MAIN, SPEECH, STUDIO } from "@/lib/ai-tasks";
import { t } from "@/lib/i18n";
import { effortName } from "./price-context";
import { purposeName, tk } from "./common";

/** A task's effort in a few words: the level, where it comes from, and what OpenAI gets; or that the provider ignores it. */
function EffortText({ use }: { use: TaskUse }) {
  if (use.model.kind !== "chat") return <span className="text-slate-400">–</span>;
  if (!use.effort) return <span className="text-slate-400">{t("ai.overview.notUsed")}</span>;
  const { level, from, sent } = use.effort;
  return (
    <span>
      {effortName(level)}
      <span className="ml-1 text-xs text-slate-500">
        ({tk(`ai.effort.from${from[0]!.toUpperCase()}${from.slice(1)}`)})
      </span>
      {sent !== level && (
        <span className="ml-1 text-xs text-slate-500">· {t("ai.effort.sentAs", { level: effortName(sent) })}</span>
      )}
    </span>
  );
}

/** One row per task: provider · model · effort as the portal takes them, from the saved set-up. Missing ones stand out. */
export function Overview({ setup, routes, efforts }: { setup: SetupView; routes: Routes; efforts: TaskEfforts }) {
  const line = (p: Purpose) => {
    const use = taskUse(setup.connections, routes, efforts, p);
    const c = use?.connection;
    const over = c && c.monthlyBudget !== null && c.spentThisMonth >= c.monthlyBudget;
    const via = !use
      ? null
      : use.via === "own"
        ? t("ai.overview.own")
        : use.via === "factory"
          ? t("ai.overview.factory")
          : tk(`ai.tasks.inherit.${use.from}`);
    return (
      <tr key={p} className={`align-top ${use ? "" : "bg-amber-50"}`}>
        <th scope="row" className="py-2 pr-4 text-left font-normal">
          {purposeName(p)}
        </th>
        <td className="py-2 pr-4">
          {use ? (
            <>
              <span className="font-medium">{use.connection.name}</span> ·{" "}
              <span className="break-all font-mono text-xs">{use.model.model}</span>
              <span className="block text-xs text-slate-500">
                {[
                  via,
                  use.standIn ? t("ai.overview.standIn") : null,
                  use.backups ? t("ai.overview.backups", { n: use.backups }) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {(c?.checkError || over) && (
                <span className="mt-0.5 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
                  {c?.checkError ? t("ai.overview.failing") : t("ai.overview.overBudget")}
                </span>
              )}
            </>
          ) : (
            <span className="text-amber-800">{t("ai.overview.missing")}</span>
          )}
        </td>
        <td className="py-2">{use ? <EffortText use={use} /> : <span className="text-slate-400">–</span>}</td>
      </tr>
    );
  };
  const group = (title: string) => (
    <tr>
      <th scope="colgroup" colSpan={3} className="pb-1 pt-4 text-left font-semibold">
        {title}
      </th>
    </tr>
  );
  return (
    <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
      <div>
        <h2 className={heading}>{t("ai.overview.title")}</h2>
        <p className="text-slate-500">{t("ai.overview.hint")}</p>
      </div>
      {!setup.enabled && <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">{t("ai.overview.off")}</p>}
      <div className="overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t("ai.overview.title")}</caption>
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
              <th scope="col" className="py-2 pr-4 font-medium">
                {t("ai.overview.task")}
              </th>
              <th scope="col" className="py-2 pr-4 font-medium">
                {t("ai.overview.uses")}
              </th>
              <th scope="col" className="py-2 font-medium">
                {t("ai.overview.effort")}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {group(t("ai.overview.text"))}
            {MAIN.map(line)}
            {line("embeddings")}
            {group(t("ai.tasks.speech"))}
            {SPEECH.map(line)}
            {group(t("ai.tasks.studio"))}
            {STUDIO.map(line)}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">{t("ai.overview.factoryHint")}</p>
    </section>
  );
}
