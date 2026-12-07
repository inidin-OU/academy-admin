"use client";

import { Alert, quiet, useData, useMay } from "@/components/shell";
import { useConfirm } from "@/components/dialog";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

type Scheduler = "portal" | "console";
const load = () => api<{ scheduler: Scheduler }>("/marketplace/scheduler");

/**
 * Who prepares the scheduled payout runs: the portal's sweep or the console's timer,
 * never both. The platform's administrators switch it; everyone with finance sees it.
 */
export function SchedulerSwitch() {
  const admin = useMay("marketplace.settings");
  const { data, error, busy, act, setData } = useData(load);
  const ask = useConfirm();
  if (!data) return <Alert text={error} />;
  const other: Scheduler = data.scheduler === "console" ? "portal" : "console";
  const flip = async () => {
    if (!(await ask.confirm({ title: t("payoutRuns.scheduler.title"), body: t(`payoutRuns.scheduler.flip.${other}`) })))
      return;
    void act(() =>
      api<{ scheduler: Scheduler }>("/marketplace/scheduler", undefined, "PUT", { scheduler: other }),
    ).then((r) => r && setData(r));
  };
  return (
    <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm">
      {ask.element}
      <span>
        <strong>{t("payoutRuns.scheduler.title")}:</strong> {t(`payoutRuns.scheduler.is.${data.scheduler}`)}
      </span>
      {admin && (
        <button type="button" className={quiet} disabled={busy} onClick={() => void flip()}>
          {t(`payoutRuns.scheduler.switchTo.${other}`)}
        </button>
      )}
      <Alert text={error} />
    </div>
  );
}

/** The page's error and who schedules the runs, in one place under the title. */
export function RunsNotices({ error }: { error: string | null }) {
  return (
    <>
      <Alert text={error} />
      <SchedulerSwitch />
    </>
  );
}
