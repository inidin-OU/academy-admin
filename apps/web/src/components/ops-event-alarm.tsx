"use client";

// The alarm on the platform's errors (ADR 0053): its alerts and its settings, under Logs → Errors and events.
import Link from "next/link";
import { useCallback, useState } from "react";
import { Alert, button, card, field, useData, useMay, when } from "@/components/shell";
import { Fold } from "@/components/fold";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import type { AlarmSettings, AlarmView, AlertView } from "@/lib/ops-events";

/** Why an alert was raised, in words: a new kind, or a spike with its window against the baseline. */
function why(a: AlertView): string {
  if (a.reason === "new") return t("opsEvents.alerts.newKind");
  const minutes = Math.max(1, Math.round((Date.parse(a.windowTo) - Date.parse(a.windowFrom)) / 60_000));
  return t("opsEvents.alerts.spikeLine", { minutes, baseline: Math.round((a.baseline ?? 0) * 10) / 10 });
}

/** Alerts, newest first: when, why, the kind (on the list), how many and the ticket they went to. */
export function AlertTable({ alerts, withKind }: { alerts: readonly AlertView[]; withKind: boolean }) {
  return (
    <div className={`${card} overflow-x-auto`}>
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-slate-500">
          <tr>
            <th className="px-3 py-2">{t("opsEvents.alerts.raised")}</th>
            <th className="px-3 py-2">{t("opsEvents.alerts.why")}</th>
            {withKind && <th className="px-3 py-2">{t("opsEvents.kind")}</th>}
            <th className="px-3 py-2 text-right">{t("opsEvents.times")}</th>
            <th className="px-3 py-2">{t("opsEvents.alerts.ticket")}</th>
          </tr>
        </thead>
        <tbody>
          {alerts.map((a) => (
            <tr key={a.id} className="border-t border-slate-100 align-top">
              <td className="whitespace-nowrap px-3 py-1.5 text-slate-500">{when(a.createdAt)}</td>
              <td className="px-3 py-1.5">{why(a)}</td>
              {withKind && (
                <td className="px-3 py-1.5">
                  <Link href={`/logs/events/${a.fingerprint}`} className="text-sky-800 hover:underline">
                    {a.msg ?? a.code ?? a.fingerprint.slice(0, 12)}
                  </Link>
                  <p className="font-mono text-xs text-slate-500">{a.component}</p>
                </td>
              )}
              <td className="px-3 py-1.5 text-right tabular-nums">{a.count}</td>
              <td className="px-3 py-1.5">
                {a.ticketId ? (
                  <Link href={`/tickets/${a.ticketId}`} className="text-sky-800 hover:underline">
                    {t("opsEvents.alerts.openTicket")}
                  </Link>
                ) : (
                  <span className="text-xs text-slate-500">{t("opsEvents.alerts.noTicket")}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The alarm, folded on the list: opened, it loads its settings and the last week's alerts. */
export function AlarmFold() {
  const [open, setOpen] = useState(false);
  return (
    <Fold title={t("opsEvents.alerts.title")} meta={t("opsEvents.alerts.meta")} card onToggle={setOpen}>
      {open && <AlarmBody />}
    </Fold>
  );
}

function AlarmBody() {
  const load = useCallback(() => api<AlarmView>("/logs/events/alarm?days=7"), []);
  const { data, error, busy, act } = useData(load);
  const mayChange = useMay("logs");
  return (
    <div className="space-y-3 text-sm">
      <p className="text-slate-600">{t("opsEvents.alerts.intro")}</p>
      <Alert text={error} />
      {data && (
        <>
          <AlarmForm
            settings={data.alarm}
            write={mayChange}
            busy={busy}
            onSave={(s) => void act(() => api("/logs/events/alarm", undefined, "PUT", s))}
          />
          <h3 className="font-semibold">{t("opsEvents.alerts.lastWeek")}</h3>
          {data.alerts.length ? (
            <AlertTable alerts={data.alerts} withKind />
          ) : (
            <p className="text-slate-500">{t("opsEvents.alerts.none")}</p>
          )}
        </>
      )}
    </div>
  );
}

const NUMBERS = ["windowMinutes", "baselineHours", "factor", "minCount"] as const;

/** The settings: switches and numbers; read only for auditors. */
function AlarmForm(props: {
  settings: AlarmSettings;
  write: boolean;
  busy: boolean;
  onSave: (s: AlarmSettings) => void;
}) {
  const [s, setS] = useState<AlarmSettings>(props.settings);
  const off = !props.write || props.busy;
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        props.onSave(s);
      }}
    >
      {(["newKinds", "spikes"] as const).map((k) => (
        <label key={k} className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={s[k]}
            disabled={off}
            onChange={(e) => setS({ ...s, [k]: e.target.checked })}
          />
          {t(`opsEvents.alerts.${k}` as MessageKey)}
        </label>
      ))}
      <div className="flex flex-wrap gap-3">
        {NUMBERS.map((k) => (
          <label key={k} className="flex flex-col gap-1">
            <span className="text-xs text-slate-500">{t(`opsEvents.alerts.${k}` as MessageKey)}</span>
            <input
              type="number"
              className={`${field} w-32`}
              value={s[k]}
              disabled={off}
              onChange={(e) => setS({ ...s, [k]: Number(e.target.value) })}
            />
          </label>
        ))}
      </div>
      <p className="text-xs text-slate-500">{t("opsEvents.alerts.spikeRule")}</p>
      {props.write && (
        <button type="submit" className={button} disabled={props.busy}>
          {t("opsEvents.alerts.save")}
        </button>
      )}
    </form>
  );
}
