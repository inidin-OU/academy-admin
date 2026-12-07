"use client";

/** The inside of a window's fold: its record, its actions, what it touches, its backups and its test accounts. */
import { Steps } from "@/components/parts";
import { button, bytes, danger, heading, quiet, when } from "@/components/shell";
import { t, type MessageKey } from "@/lib/i18n";
import { CopyId } from "./fields";
import { locked, type Window } from "./model";

const STEPS = ["s1", "s2", "s3", "s4", "s5"] as const;

/** The mails about a window that could not be sent, of all its notices together. */
const failedMails = (w: Window) =>
  (w.notices.announced?.failed ?? 0) +
  (w.notices.changed?.failed ?? 0) +
  (w.notices.cancelled?.failed ?? 0) +
  (w.notices.live_affected?.failed ?? 0);

/** A window's reason, public note and record: who planned, announced, locked, ended or cancelled it, and the mails. */
export function WindowRecord({ w }: { w: Window }) {
  const n = (k: "announced" | "changed" | "cancelled" | "live_affected") => w.notices[k]?.sent ?? 0;
  const failed = failedMails(w);
  return (
    <>
      {w.overrun && <p className="text-amber-800">{t("maintenance.overrun")}</p>}
      <p className="whitespace-pre-line text-slate-700">{w.reason}</p>
      {Object.entries(w.publicNote).length > 0 && (
        <p className="text-slate-600">
          {Object.entries(w.publicNote)
            .map(([l, v]) => `${l}: ${v}`)
            .join(" · ")}
        </p>
      )}
      <ul className="space-y-0.5 text-slate-500">
        <li>{t("maintenance.planned", { at: when(w.createdAt), who: w.createdBy })}</li>
        {w.announcedAt && (
          <li>{t("maintenance.announcedAt", { at: when(w.announcedAt), who: w.announcedBy ?? "—" })}</li>
        )}
        {w.shortNotice && <li>{t("maintenance.shortNotice", { reason: w.shortNotice })}</li>}
        {w.lockStart && (locked(w.phase) || w.endedAt) && (
          <li>
            {t("maintenance.lockedAt", { at: when(w.lockStart) })}
            {w.lockedBy ? ` ${t("maintenance.by", { who: w.lockedBy })}` : ""}
          </li>
        )}
        {w.endedAt && <li>{t("maintenance.endedAt", { at: when(w.endedAt), who: w.endedBy ?? "—" })}</li>}
        {w.cancelledAt && (
          <li>{t("maintenance.cancelledAt", { at: when(w.cancelledAt), who: w.cancelledBy ?? "—" })}</li>
        )}
        {(w.announcedAt || w.cancelledAt) && (
          <li>
            {t("maintenance.mails", {
              announced: n("announced"),
              changed: n("changed"),
              cancelled: n("cancelled"),
              live: n("live_affected"),
              failed,
            })}
          </li>
        )}
      </ul>
    </>
  );
}

/** The actions on a window still ahead: announce (while a draft), change, cancel and, for admins, lock. */
export function WindowActions({
  w,
  admin,
  busy,
  onAnnounce,
  onChange,
  onCancel,
  onLock,
}: {
  w: Window;
  admin: boolean;
  busy: boolean;
  onAnnounce: () => Promise<void>;
  onChange: () => void;
  onCancel: () => Promise<void>;
  onLock: () => Promise<void>;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {w.phase === "draft" && (
        <button type="button" className={button} disabled={busy} onClick={() => void onAnnounce()}>
          {t("maintenance.announce")}
        </button>
      )}
      <button type="button" className={quiet} disabled={busy} onClick={() => onChange()}>
        {t("maintenance.change")}
      </button>
      <button type="button" className={quiet} disabled={busy} onClick={() => void onCancel()}>
        {t("maintenance.cancelWindow")}
      </button>
      {admin && (
        <button type="button" className={danger} disabled={busy} onClick={() => void onLock()}>
          {t("maintenance.lock")}
        </button>
      )}
    </div>
  );
}

/** The live sessions in a window's time, with their host to tell. */
export function AffectedList({ w }: { w: Window }) {
  return (
    <div>
      <h3 className={heading}>{t("maintenance.affected")}</h3>
      <p className="text-slate-500">{t("maintenance.affectedHint")}</p>
      {w.affected.length === 0 ? (
        <p className="text-slate-500">{t("maintenance.affectedNone")}</p>
      ) : (
        <ul className="space-y-0.5" data-testid={`affected-${w.id}`}>
          {w.affected.map((a) => (
            <li key={a.id}>
              {t("maintenance.affectedRow", {
                title: a.title,
                organisation: a.organisation,
                host: [a.host, a.hostEmail].filter(Boolean).join(", ") || "—",
                at: when(a.startsAt),
                minutes: a.minutes,
              })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A window's backups: while locked how to take one, the window's id to copy, and each backup with its restore. */
export function WindowBackups({ w }: { w: Window }) {
  return (
    <div className="space-y-2">
      <h3 className={heading}>{t("maintenance.backups")}</h3>
      {locked(w.phase) && (
        <div className="space-y-2">
          <p className="text-slate-500">{t("maintenance.backupHow")}</p>
          <Steps items={STEPS.map((s) => ({ title: t(`maintenance.backupSteps.${s}`) }))} />
        </div>
      )}
      <CopyId label={t("maintenance.windowId")} value={w.id} />
      {w.backups.length === 0 ? (
        <p className="text-slate-500">{t("maintenance.backupsNone")}</p>
      ) : (
        <ul className="space-y-1">
          {w.backups.map((b) => (
            <li key={b.id}>
              {t("maintenance.backupRow", {
                at: when(b.startedAt),
                status: t(`maintenance.backupStatus.${b.status}` as MessageKey),
                size: b.sizeBytes === null ? "—" : bytes(b.sizeBytes),
                checksum: b.checksum?.slice(0, 12) ?? "—",
              })}
              {b.status === "done" && <CopyId label={t("maintenance.backupId")} value={b.id} />}
              {b.error && <span className="text-red-700"> {b.error}</span>}
              {b.restoredAt && (
                <span>
                  {" "}
                  ·{" "}
                  {t("maintenance.restoreRow", {
                    at: when(b.restoredAt),
                    status: b.restoreStatus ? t(`maintenance.backupStatus.${b.restoreStatus}` as MessageKey) : "—",
                  })}
                </span>
              )}
              {b.restoreError && <span className="text-red-700"> {b.restoreError}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A locked window's test accounts and its last actions: set the accounts, move the end time, end it. */
export function TestAccounts({
  w,
  write,
  admin,
  busy,
  onAccounts,
  onEndTime,
  onEnd,
}: {
  w: Window;
  write: boolean;
  admin: boolean;
  busy: boolean;
  onAccounts: () => void;
  onEndTime: () => void;
  onEnd: () => Promise<void>;
}) {
  return (
    <div className="space-y-2">
      <h3 className={heading}>{t("maintenance.testAccounts")}</h3>
      <p className="text-slate-500">
        {w.testAccounts.length ? w.testAccounts.join(", ") : t("maintenance.testAccountsNone")}
      </p>
      <div className="flex flex-wrap gap-2">
        {admin && (
          <button type="button" className={quiet} disabled={busy} onClick={() => onAccounts()}>
            {t("maintenance.testAccounts")}
          </button>
        )}
        {write && (
          <button type="button" className={quiet} disabled={busy} onClick={() => onEndTime()}>
            {t("maintenance.endTime")}
          </button>
        )}
        {admin && (
          <button type="button" className={button} disabled={busy} onClick={() => void onEnd()}>
            {t("maintenance.end")}
          </button>
        )}
      </div>
    </div>
  );
}
