"use client";

import { useEffect, useState } from "react";
import { Alert, Shell, Title, useMay, useData } from "@/components/shell";
import { Count, SaveBar } from "@/components/parts";
import { Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { euroPerPoint, type PricingCosts } from "@/lib/finance";
import { t } from "@/lib/i18n";
import {
  load,
  TABS,
  pricingBody,
  type Addon,
  type CourseFeature,
  type Courses,
  type Learner,
  type Plan,
  type View,
} from "./_parts/model";
import { AddonsTab } from "./_parts/addons-tab";
import { CostsTab } from "./_parts/costs-tab";
import { CoursesTab } from "./_parts/courses-tab";
import { FeaturesTab } from "./_parts/features-tab";
import { LearnersTab } from "./_parts/learners-tab";
import { PlansTab } from "./_parts/plans-tab";

/** The price list (the portal's Platform → Pricing): organisation plans, the learners' side, courses on request and the cost assumptions, with margins while typing. */
export default function PricingPage() {
  return (
    <Shell>
      <PricingBody />
    </Shell>
  );
}

function PricingBody() {
  const { data, error, busy, act } = useData(load);
  const write = useMay("billing");
  const [view, setView] = useState<View | null>(null);
  const [saved, setSaved] = useState(false);
  const [tab, setTab] = useTab(TABS);
  useEffect(() => {
    if (data) setView(data);
  }, [data]);
  if (!view)
    return (
      <>
        <Title title={t("pricing.title")} />
        <Alert text={error} />
      </>
    );
  const c = view.costs;
  const setPlan = (key: string, patch: Partial<Plan>) =>
    setView({ ...view, plans: view.plans.map((p) => (p.key === key ? { ...p, ...patch } : p)) });
  const setLearner = (patch: Partial<Learner>) => setView({ ...view, learner: { ...view.learner, ...patch } });
  const setCourses = (patch: Partial<Courses>) => setView({ ...view, courses: { ...view.courses, ...patch } });
  const setAddon = (key: string, patch: Partial<Addon>) =>
    setView({ ...view, addons: view.addons!.map((a) => (a.key === key ? { ...a, ...patch } : a)) });
  const setFeature = (key: string, patch: Partial<CourseFeature>) =>
    setView({ ...view, courseFeatures: view.courseFeatures!.map((f) => (f.key === key ? { ...f, ...patch } : f)) });
  const perPoint = euroPerPoint(view.learner.monthCents, view.courses.pointsMonth);
  const changed = !!data && JSON.stringify(view) !== JSON.stringify(data);

  const setCost = (k: keyof PricingCosts, v: number | null) => setView({ ...view, costs: { ...c, [k]: v ?? 0 } });

  async function save() {
    setSaved(false);
    const r = await act(() => api<View>("/pricing", undefined, "PUT", pricingBody(view!)));
    if (r) setSaved(true);
  }

  return (
    <>
      <Title
        title={t("pricing.title")}
        intro={`${t("pricing.intro", { buffer: c.buffer, target: c.targetMargin })} ${t("pricing.takesEffect")}`}
      />
      <Tabs
        tabs={TABS}
        value={tab}
        onPick={setTab}
        label={(k) => t(`pricing.tabs.${k}`)}
        badge={(k) =>
          k === "addons" && view.addons ? (
            <Count n={view.addons.length} />
          ) : k === "features" && view.courseFeatures ? (
            <Count n={view.courseFeatures.length} />
          ) : k === "plans" ? (
            <Count n={view.plans.length} />
          ) : null
        }
      />
      {tab === "plans" && <PlansTab view={view} write={write} setPlan={setPlan} />}
      {tab === "addons" && <AddonsTab view={view} write={write} setAddon={setAddon} />}
      {tab === "learners" && <LearnersTab view={view} write={write} setLearner={setLearner} />}
      {tab === "courses" && <CoursesTab view={view} write={write} setCourses={setCourses} />}
      {tab === "features" && <FeaturesTab view={view} write={write} perPoint={perPoint} setFeature={setFeature} />}
      {tab === "costs" && <CostsTab c={c} write={write} setCost={setCost} />}

      {/* One draft over all tabs, saved together: the bar stays in sight while anything is changed. */}
      <SaveBar
        canWrite={write}
        changed={changed}
        busy={busy}
        onSave={() => void save()}
        onDiscard={() => data && setView(data)}
        note={!changed && saved ? t("pricing.saved") : undefined}
        error={<Alert text={error} />}
      />
    </>
  );
}
