"use client";

/** Operations → Maintenance: the page with its state band, its tabs and the dialogs to plan a window or lock now. */
import { ConfirmAgain } from "@/components/confirm-again";
import { FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { Count, More, Stats } from "@/components/parts";
import { Alert, button, danger, field, Shell, Title, useMay, useData, when } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { ZonedInput } from "@/components/zone-hint";
import { Notes, WindowFields } from "./fields";
import { instant, local, locked, notesOf, open, type Data } from "./model";
import { SettingsTab } from "./settings-tab";
import { WindowFold } from "./window-fold";

const load = () => api<Data>("/maintenance");

const TABS = ["windows", "past", "settings"] as const;

/**
 * Operations → Maintenance (the portal's ADR 0284). On top the state at a glance (lock, next window,
 * deploy rule); below the windows, the past ones and the settings, each a tab. Every window is one
 * folded line; planning, locking, changing, test accounts and the end time open in a pop-up.
 */
export default function MaintenancePage() {
  return (
    <Shell>
      <MaintenanceBody />
    </Shell>
  );
}

function MaintenanceBody() {
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("maintenance");
  const admin = useMay("maintenance.lock");
  const [tab, setTab] = useTab(TABS);
  const plan = useDialog();
  const lockNow = useDialog();
  const ask = useConfirm();

  if (!data)
    return (
      <>
        <Title title={t("maintenance.title")} />
        <Alert text={error} />
      </>
    );
  const current = data.windows.filter((w) => open(w.phase) || locked(w.phase));
  const past = data.windows.filter((w) => !open(w.phase) && !locked(w.phase));
  const lockUnderWay = current.find((w) => locked(w.phase));
  const next = current.filter((w) => open(w.phase)).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];

  return (
    <>
      <Title
        title={t("maintenance.title")}
        intro={t("maintenance.intro")}
        actions={
          write && (
            <>
              <button type="button" className={button} onClick={() => plan.show()}>
                + {t("maintenance.planOne")}
              </button>
              {admin && !lockUnderWay && (
                <button type="button" className={danger} onClick={() => lockNow.show()}>
                  {t("maintenance.lockNow")}
                </button>
              )}
            </>
          )
        }
      />
      <Alert text={error} />
      <Stats
        items={[
          lockUnderWay
            ? {
                label: t("maintenance.band.lock"),
                value: t(`maintenance.phases.${lockUnderWay.phase}` as MessageKey),
                hint: t("maintenance.band.since", { at: when(lockUnderWay.lockStart ?? lockUnderWay.startsAt) }),
                warn: true,
              }
            : { label: t("maintenance.band.lock"), value: t("maintenance.band.open") },
          next
            ? {
                label: t("maintenance.band.next"),
                value: when(next.startsAt),
                hint: t(`maintenance.phases.${next.phase}` as MessageKey),
              }
            : { label: t("maintenance.band.next"), value: t("maintenance.band.nextNone") },
          {
            label: t("maintenance.band.gate"),
            value: t(data.deployGate ? "maintenance.band.gateOn" : "maintenance.band.gateOff"),
            hint: data.waitingDeploys.length
              ? t("maintenance.band.waiting", { count: data.waitingDeploys.length })
              : undefined,
            warn: data.waitingDeploys.length > 0,
          },
        ]}
      />

      {admin ? <ConfirmAgain hint={t("maintenance.confirmHint")} /> : <More text={t("maintenance.adminsOnly")} />}

      <Tabs
        tabs={TABS}
        value={tab}
        onPick={setTab}
        label={(k) => t(`maintenance.tabs.${k}`)}
        badge={(k) =>
          k === "windows" ? (
            <Count n={current.length} warn={!!lockUnderWay} />
          ) : k === "past" ? (
            <Count n={past.length} />
          ) : null
        }
      />

      {tab === "windows" && (
        <Panel id="windows">
          {current.length === 0 && <p className="text-sm text-slate-500">{t("maintenance.none")}</p>}
          <div className="space-y-2">
            {current.map((w) => (
              <WindowFold
                key={`${w.id}-${w.phase}-${w.startsAt}-${w.plannedEndAt}`}
                w={w}
                data={data}
                write={write}
                admin={admin}
                busy={busy}
                act={act}
                reload={reload}
                ask={ask}
              />
            ))}
          </div>
        </Panel>
      )}

      {tab === "past" && (
        <Panel id="past">
          {past.length === 0 && <p className="text-sm text-slate-500">{t("maintenance.none")}</p>}
          <div className="space-y-2">
            {past.map((w) => (
              <WindowFold
                key={w.id}
                w={w}
                data={data}
                write={false}
                admin={false}
                busy={busy}
                act={act}
                reload={reload}
                ask={ask}
              />
            ))}
          </div>
        </Panel>
      )}

      {tab === "settings" && <SettingsTab data={data} admin={admin} busy={busy} act={act} ask={ask} />}

      <FormDialog
        {...plan.props}
        title={t("maintenance.planOne")}
        size="lg"
        submitLabel={t("maintenance.create")}
        onSubmit={async (f) => {
          await api("/maintenance", {
            startsAt: instant(f.get("startsAt")),
            plannedEndAt: instant(f.get("plannedEndAt")),
            reason: String(f.get("reason")),
            publicNote: notesOf(f),
          });
          await reload();
        }}
      >
        <WindowFields />
      </FormDialog>

      <FormDialog
        {...lockNow.props}
        title={t("maintenance.lockNow")}
        description={t("maintenance.lockNowHint")}
        size="lg"
        danger
        submitLabel={t("maintenance.lock")}
        onSubmit={async (f) => {
          if (
            !(await ask.confirm({
              title: t("maintenance.lockNow"),
              body: t("maintenance.lockConfirm"),
              danger: true,
              confirmLabel: t("maintenance.lock"),
            }))
          )
            return false;
          await api("/maintenance/lock-now", {
            plannedEndAt: instant(f.get("plannedEndAt")),
            reason: String(f.get("reason")),
            publicNote: notesOf(f),
          });
          await reload();
        }}
      >
        <label className="grid gap-1">
          {t("maintenance.plannedEndAt")}
          <ZonedInput
            name="plannedEndAt"
            required
            defaultValue={local(new Date(Date.now() + 3600_000).toISOString())}
          />
        </label>
        <label className="grid gap-1">
          {t("maintenance.reason")}
          <textarea className={field} name="reason" required minLength={3} maxLength={2000} rows={2} />
        </label>
        <Notes />
      </FormDialog>

      {ask.element}
    </>
  );
}
