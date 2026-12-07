"use client";

/** One maintenance window as a folded line, with the dialogs to change it, set its test accounts or its end. */
import { FormDialog, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { field, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { ZonedInput } from "@/components/zone-hint";
import { QuietStatus, WindowFields } from "./fields";
import { instant, local, locked, notesOf, open, type Act, type Ask, type Data, type Window } from "./model";
import { AffectedList, TestAccounts, WindowActions, WindowBackups, WindowRecord } from "./window-parts";

const LEAD_MS = 48 * 3600_000;

/**
 * One window as one folded line ("from – until", phase, affected, announced or not); open while the
 * portal is locked. Inside: its record, what it touches, the backups and its actions.
 */
export function WindowFold({
  w,
  data,
  write,
  admin,
  busy,
  act,
  reload,
  ask,
}: {
  w: Window;
  data: Data;
  write: boolean;
  admin: boolean;
  busy: boolean;
  act: Act;
  reload: () => Promise<void>;
  ask: Ask;
}) {
  const change = useDialog();
  const accounts = useDialog();
  const endTime = useDialog();
  const shown = w.lockStart ?? w.startsAt;
  const isCurrent = open(w.phase) || locked(w.phase);
  const tone = locked(w.phase) ? "danger" : w.phase === "warning" || w.overrun ? "warn" : "default";
  const meta = [
    t(`maintenance.phases.${w.phase}` as MessageKey),
    isCurrent ? t("maintenance.affectedCount", { count: w.affected.length }) : null,
    w.announcedAt ? t("maintenance.announcedShort") : t("maintenance.notAnnounced"),
    w.overrun ? t("maintenance.overrunShort") : null,
  ]
    .filter(Boolean)
    .join(" · ");

  async function announce() {
    if (
      !(await ask.confirm({
        title: t("maintenance.announce"),
        body: t("maintenance.announceConfirm"),
        confirmLabel: t("maintenance.announce"),
      }))
    )
      return;
    let shortNotice: string | undefined;
    if (Date.parse(w.startsAt) - Date.now() < LEAD_MS) {
      shortNotice =
        (
          await ask.prompt({
            title: t("maintenance.announce"),
            reason: {
              label: t("maintenance.shortNoticeAsk", { hours: data.leadHours }),
              required: true,
              multiline: true,
            },
          })
        )?.trim() || undefined;
      if (!shortNotice) return;
    }
    void act(() => api(`/maintenance/${w.id}/announce`, shortNotice ? { shortNotice } : {}));
  }
  async function lock() {
    if (
      !(await ask.confirm({
        title: t("maintenance.lock"),
        body: t("maintenance.lockConfirm"),
        danger: true,
        confirmLabel: t("maintenance.lock"),
      }))
    )
      return;
    const reason = w.announcedAt
      ? undefined
      : (
          await ask.prompt({
            title: t("maintenance.lock"),
            danger: true,
            confirmLabel: t("maintenance.lock"),
            reason: { label: t("maintenance.lockReason"), required: true, multiline: true },
          })
        )?.trim();
    if (!w.announcedAt && !reason) return;
    void act(() => api(`/maintenance/${w.id}/lock`, reason ? { reason } : {}));
  }
  async function cancel() {
    if (
      await ask.confirm({
        title: t("maintenance.cancelWindow"),
        body: t("maintenance.cancelConfirm"),
        danger: true,
        confirmLabel: t("maintenance.cancelWindow"),
      })
    )
      void act(() => api(`/maintenance/${w.id}/cancel`, {}));
  }
  async function end() {
    if (
      !(await ask.confirm({
        title: t("maintenance.end"),
        body: t("maintenance.endConfirm"),
        confirmLabel: t("maintenance.end"),
      }))
    )
      return;
    if (
      !w.backups.some((b) => b.status === "done") &&
      !(await ask.confirm({
        title: t("maintenance.end"),
        body: t("maintenance.endNoBackup"),
        danger: true,
        confirmLabel: t("maintenance.end"),
      }))
    )
      return;
    void act(() => api(`/maintenance/${w.id}/end`, {}));
  }

  return (
    <>
      <Fold
        id={w.id}
        title={t("maintenance.window", { from: when(shown), until: when(w.plannedEndAt) })}
        meta={meta}
        tone={tone}
        open={locked(w.phase)}
        aside={
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
            {t(`maintenance.phases.${w.phase}` as MessageKey)}
          </span>
        }
      >
        <WindowRecord w={w} />

        {open(w.phase) && write && (
          <WindowActions
            w={w}
            admin={admin}
            busy={busy}
            onAnnounce={announce}
            onChange={() => change.show()}
            onCancel={cancel}
            onLock={lock}
          />
        )}

        {isCurrent && <AffectedList w={w} />}

        {locked(w.phase) && <QuietStatus status={data.status} />}

        {(locked(w.phase) || w.backups.length > 0) && <WindowBackups w={w} />}

        {locked(w.phase) && (
          <TestAccounts
            w={w}
            write={write}
            admin={admin}
            busy={busy}
            onAccounts={() => accounts.show()}
            onEndTime={() => endTime.show()}
            onEnd={end}
          />
        )}
      </Fold>

      <FormDialog
        {...change.props}
        title={t("maintenance.change")}
        description={t("maintenance.window", { from: when(shown), until: when(w.plannedEndAt) })}
        size="lg"
        submitLabel={t("maintenance.save")}
        onSubmit={async (f) => {
          await api(`/maintenance/${w.id}`, undefined, "PUT", {
            startsAt: instant(f.get("startsAt")),
            plannedEndAt: instant(f.get("plannedEndAt")),
            reason: String(f.get("reason")),
            publicNote: notesOf(f),
          });
          await reload();
        }}
      >
        <WindowFields w={w} />
      </FormDialog>

      <FormDialog
        {...accounts.props}
        title={t("maintenance.testAccounts")}
        submitLabel={t("maintenance.testAccountsSave")}
        onSubmit={async (f) => {
          const emails = String(f.get("emails") ?? "")
            .split(/[\s,;]+/)
            .map((s) => s.trim())
            .filter(Boolean);
          await api(`/maintenance/${w.id}/test-accounts`, undefined, "PUT", { emails });
          await reload();
        }}
      >
        <label className="grid gap-1">
          {t("maintenance.testAccountsHint")}
          <textarea className={field} name="emails" rows={4} defaultValue={w.testAccounts.join("\n")} />
        </label>
      </FormDialog>

      <FormDialog
        {...endTime.props}
        title={t("maintenance.endTime")}
        size="sm"
        submitLabel={t("maintenance.endTimeSave")}
        onSubmit={async (f) => {
          await api(`/maintenance/${w.id}/end-time`, undefined, "PUT", {
            plannedEndAt: instant(f.get("plannedEndAt")),
          });
          await reload();
        }}
      >
        <label className="grid gap-1">
          {t("maintenance.endTime")}
          <ZonedInput name="plannedEndAt" required defaultValue={local(w.plannedEndAt)} />
        </label>
      </FormDialog>
    </>
  );
}
