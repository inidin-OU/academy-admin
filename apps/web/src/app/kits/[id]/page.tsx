"use client";

import { useCallback, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { Alert, Shell, Title, useMay, useData, useMe } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { useConfirm } from "@/components/dialog";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { reviewsKits, type Overview } from "@/lib/kits";
import { PauseButton, StatusBand } from "./status-band";
import type { Topic } from "./model";
import { ActivityTab } from "./activity-tab";
import { BlocksTab } from "./blocks-tab";
import { LanguagesTab } from "./languages-tab";
import { ReviewTab } from "./review-tab";
import { SettingsTab } from "./settings-tab";
import { SourcesTab } from "./sources-tab";

const TABS = ["blocks", "review", "sources", "languages", "activity", "settings"] as const;

/** One course of the factory: where it stands, what runs now, what waits for a person; the details in tabs. */
export default function KitPage() {
  return (
    <Shell>
      <KitBody />
    </Shell>
  );
}

function KitBody() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const write = useMay("kits");
  const decide = reviewsKits(useMe().staff.roles);
  const [tab, setTab] = useTab(TABS);
  const ask = useConfirm();
  const load = useCallback(async () => {
    const [{ topic }, { overview }] = await Promise.all([
      api<{ topic: Topic }>(`/kits/${id}`),
      api<{ overview: Overview }>(`/kits/${id}/overview`),
    ]);
    return { topic, overview };
  }, [id]);
  const { data, error, busy, act, reload } = useData(load);
  // Every ten seconds while the factory works on the course.
  const going = data
    ? data.overview.counts.working +
        data.overview.counts.inLine +
        data.overview.counts.retrying +
        data.overview.other.filter((o) => o.status !== "failed" && o.status !== "waiting").length >
      0
    : false;
  useEffect(() => {
    if (!going) return;
    const timer = setInterval(() => void reload(), 10_000);
    return () => clearInterval(timer);
  }, [going, reload]);

  if (!data)
    return (
      <>
        <Title title={t("kits.title")} />
        <Alert text={error} />
      </>
    );
  const { topic, overview: o } = data;

  async function remove() {
    if (
      !(await ask.confirm({
        title: t("kits.delete"),
        body: t("kits.deleteConfirm", { title: topic.title, blocks: topic.blockList.length }),
        confirmLabel: t("kits.delete"),
        danger: true,
      }))
    )
      return;
    const done = await act(() => api(`/kits/${id}`, undefined, "DELETE").then(() => true));
    if (done) router.push("/kits");
  }

  const reviewCount = o.counts.waitsApproval + o.counts.needsLook;
  return (
    <>
      {ask.element}
      <div className="flex flex-wrap items-center gap-3">
        <Title title={topic.title} />
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${o.pausedAt ? "bg-amber-100 text-amber-900" : "bg-sky-100 text-sky-900"}`}
        >
          {o.pausedAt ? t("kits.course.states.paused") : t(`kits.course.phases.${o.phase}`)}
        </span>
        {topic.archivedAt && (
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">{t("kits.archived")}</span>
        )}
        {write && <PauseButton topicId={id} o={o} busy={busy} act={act} />}
      </div>
      <p className="-mt-2 text-sm text-slate-500">
        {topic.plan
          ? t("kits.course.summary", {
              audience: topic.plan.audience,
              hours: topic.plan.hours,
              blocks: o.total,
              modules: o.modules.filter((m) => m.key).length,
            })
          : t("kits.course.summaryNoPlan")}
      </p>
      <Alert text={error} />

      <StatusBand
        topicId={id}
        o={o}
        write={write}
        busy={busy}
        act={act}
        onPlan={() => setTab("settings")}
        onReview={() => setTab("review")}
        onActivity={() => setTab("activity")}
      />

      <Tabs
        tabs={TABS}
        value={tab}
        onPick={setTab}
        label={(k) => t(`kits.course.tabs.${k}`)}
        badge={(k) =>
          k === "review" && reviewCount > 0 ? (
            <span className="rounded-full bg-amber-100 px-1.5 text-xs text-amber-900">{reviewCount}</span>
          ) : null
        }
      />
      {tab === "blocks" && (
        <Panel id="blocks">
          <BlocksTab topicId={id} o={o} write={write} decide={decide} busy={busy} act={act} />
        </Panel>
      )}
      {tab === "review" && (
        <Panel id="review">
          <ReviewTab o={o} write={write} decide={decide} busy={busy} act={act} />
        </Panel>
      )}
      {tab === "sources" && (
        <Panel id="sources">
          <SourcesTab topicId={id} write={write} busy={busy} act={act} />
        </Panel>
      )}
      {tab === "languages" && (
        <Panel id="languages">
          <LanguagesTab topicId={id} write={write} busy={busy} act={act} />
        </Panel>
      )}
      {tab === "activity" && (
        <Panel id="activity">
          <ActivityTab topicId={id} topic={topic} o={o} write={write} busy={busy} act={act} />
        </Panel>
      )}
      {tab === "settings" && (
        <Panel id="settings">
          <SettingsTab
            topic={topic}
            o={o}
            write={write}
            decide={decide}
            busy={busy}
            act={act}
            remove={() => void remove()}
          />
        </Panel>
      )}
    </>
  );
}
