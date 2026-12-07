"use client";

/** The server page's restore tab: the operator's restore-check setting and the checks run, with their own data. */
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { Alert, card, field, heading, quiet, useMay, useData, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { TONE, type Level } from "./tone";

interface RestoreCheck {
  id: string;
  evidence: string;
  trigger: "timer" | "manual";
  status: "running" | "passed" | "failed";
  startedAt: string;
  finishedAt: string | null;
  backupTakenAt: string | null;
  checks: { key: string; ok: boolean; detail: string }[];
  ticketNumber: string | null;
}
const SYSTEMS = ["borgmatic", "borg", "restic", "commands"] as const;
type BackupSystem = (typeof SYSTEMS)[number];
interface RestoreSwitch {
  enabled: boolean;
  system: BackupSystem | null;
  since: string | null;
}
const loadRestoreChecks = () =>
  api<{ available: boolean; setting?: RestoreSwitch; checks: RestoreCheck[] }>("/restore-checks");
const RESTORE_TONE: Record<RestoreCheck["status"], Level> = { passed: "ok", failed: "critical", running: "warning" };

/**
 * The monthly restore checks of the newest backup (the portal's ADR 0380), each with its protocol as
 * evidence. The check is the operator's choice (its ADR 0390): off, the installation checks its
 * backups its own way and nothing is reported here; on, it runs with the backup system picked here.
 */
export function RestoreChecks() {
  const { data, error, busy, act } = useData(loadRestoreChecks);
  const write = useMay("restoreChecks");
  const setting = data?.setting ?? null;
  const save = (next: { enabled: boolean; system: BackupSystem }) =>
    act(() => api("/restore-checks/setting", undefined, "PUT", next));
  const system: BackupSystem = setting?.system ?? "borgmatic";
  return (
    <section>
      <h2 className={heading}>{t("server.restore.title")}</h2>
      <More text={t("server.restore.intro")} className="mb-2 text-sm text-slate-500" />
      <Alert text={error} />
      {data && !data.available && <p className="text-sm text-slate-500">{t("server.restore.unavailable")}</p>}
      {data?.available && setting && (
        <RestoreSetting setting={setting} system={system} write={write} busy={busy} save={save} />
      )}
      {data?.available && setting?.enabled !== false && data.checks.length === 0 && (
        <p className="text-sm text-slate-500">{t("server.restore.none")}</p>
      )}
      {data && data.checks.length > 0 && (
        <ul className={`${card} divide-y divide-slate-100 text-sm`}>
          {data.checks.map((c) => {
            const failed = c.checks.filter((x) => !x.ok).map((x) => x.key);
            const tone = TONE[RESTORE_TONE[c.status]];
            return (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                <div>
                  <span
                    className={`mr-2 inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium ${tone.band} ${tone.text}`}
                  >
                    <span className={`size-2 rounded-full ${tone.dot}`} aria-hidden />
                    {t(`server.restore.status.${c.status}` as MessageKey)}
                  </span>
                  {t("server.restore.line", {
                    evidence: c.evidence,
                    at: when(c.startedAt),
                    trigger: t(`server.restore.triggers.${c.trigger}` as MessageKey),
                  })}
                  {c.backupTakenAt && (
                    <span className="text-slate-500">
                      {" "}
                      · {t("server.restore.backup", { at: when(c.backupTakenAt) })}
                    </span>
                  )}
                  {failed.length > 0 && (
                    <span className="text-red-700">
                      {" "}
                      · {t("server.restore.failedChecks", { checks: failed.join(", ") })}
                    </span>
                  )}
                  {c.ticketNumber && (
                    <span className="text-slate-500"> · {t("server.restore.ticket", { number: c.ticketNumber })}</span>
                  )}
                </div>
                {c.status !== "running" && (
                  <a className={quiet} href={`/api/restore-checks/${c.id}/protocol`} download>
                    {t("server.restore.protocol")}
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** The restore check's setting, folded: the switch, since when it is on, and the backup system it checks. */
function RestoreSetting({
  setting,
  system,
  write,
  busy,
  save,
}: {
  setting: RestoreSwitch;
  system: BackupSystem;
  write: boolean;
  busy: boolean;
  save: (next: { enabled: boolean; system: BackupSystem }) => Promise<unknown>;
}) {
  return (
    <div className="mb-3">
      <Fold
        title={t("server.restore.settings")}
        card
        meta={[
          t(setting.enabled ? "server.restore.on" : "server.restore.off"),
          t(`server.restore.systems.${system}` as MessageKey),
        ].join(" · ")}
      >
        <div className="space-y-2">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={setting.enabled}
              disabled={!write || busy}
              onChange={(e) => void save({ enabled: e.target.checked, system })}
            />
            <span>
              <span className="font-medium">{t("server.restore.switch")}</span>
              <span className="block text-slate-500">
                {t(setting.enabled ? "server.restore.onHint" : "server.restore.offHint")}
              </span>
              {setting.enabled && setting.since && (
                <span className="block text-xs text-slate-400">
                  {t("server.restore.since", { at: when(setting.since) })}
                </span>
              )}
            </span>
          </label>
          <label className="block">
            <span className="text-slate-500">{t("server.restore.system")}</span>
            <select
              className={`${field} mt-1 block`}
              value={system}
              disabled={!write || busy}
              onChange={(e) => void save({ enabled: setting.enabled, system: e.target.value as BackupSystem })}
            >
              {SYSTEMS.map((x) => (
                <option key={x} value={x}>
                  {t(`server.restore.systems.${x}` as MessageKey)}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-xs text-slate-500">
              {t(`server.restore.systemHints.${system}` as MessageKey)}
            </span>
          </label>
        </div>
      </Fold>
    </div>
  );
}
