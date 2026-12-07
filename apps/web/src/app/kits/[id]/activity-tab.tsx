"use client";

/** The activity tab: every job of the factory with its log and models, and the research. */
import { useCallback } from "react";
import { KitActivity } from "@/components/kit-activity";
import { Fold } from "@/components/fold";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { type KitAct as Act, type KitJob, type Overview } from "@/lib/kits";
import { useTabData, type Research, type Topic } from "./model";

/** Everything the factory did, for those who look into it: every job with its log and models, and the research. */
export function ActivityTab({
  topicId,
  topic,
  o,
  write,
  busy,
  act,
}: {
  topicId: string;
  topic: Topic;
  o: Overview;
  write: boolean;
  busy: boolean;
  act: Act;
}) {
  const { data } = useTabData(
    useCallback(async () => {
      const [{ jobs }, { research }] = await Promise.all([
        api<{ jobs: KitJob[] }>(`/kits/${topicId}/jobs`),
        api<{ research: Research[] }>(`/kits/${topicId}/research`),
      ]);
      return { jobs, research };
    }, [topicId]),
    act,
  );
  if (!data) return null;
  return (
    <>
      <KitActivity
        jobs={data.jobs}
        write={write}
        busy={busy}
        act={act}
        course={{
          blocks: topic.blockList,
          modules: o.modules.map((m) => ({
            key: m.key,
            number: m.number,
            title: m.title,
            blocks: m.blocks.map((b) => ({ key: b.key, number: b.number })),
          })),
        }}
      />
      <Fold title={t("kits.research.title")} meta={String(data.research.length)}>
        <ul className="space-y-1">
          {data.research.slice(0, 50).map((r) => (
            <li key={r.id}>
              <details>
                <summary className="cursor-pointer">
                  <span className="text-slate-500">{r.stage} · </span>
                  {r.question}
                </summary>
                <p className="mt-1 whitespace-pre-wrap text-slate-700">
                  {r.pruned ? t("kits.research.pruned") : (r.answer ?? t("kits.research.nothing"))}
                </p>
              </details>
            </li>
          ))}
        </ul>
      </Fold>
    </>
  );
}
