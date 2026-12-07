"use client";

/** The maintenance page's settings tab: who is told and when, and the deploy gate with the deploys it holds back. */
import { More } from "@/components/parts";
import { card, heading, number, quiet, when } from "@/components/shell";
import { Panel } from "@/components/tabs";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { Act, Ask, Data } from "./model";

/** The settings tab: the recipients and lead time, and the deploy gate; admins switch the gate after a confirm. */
export function SettingsTab({
  data,
  admin,
  busy,
  act,
  ask,
}: {
  data: Data;
  admin: boolean;
  busy: boolean;
  act: Act;
  ask: Ask;
}) {
  return (
    <Panel id="settings">
      <section className={`${card} space-y-2 px-4 py-3 text-sm text-slate-600`}>
        <p>
          {t("maintenance.recipients", { count: number.format(data.recipients) })}{" "}
          {t("maintenance.lead", { hours: data.leadHours })}
        </p>
        <p>{t("maintenance.zone")}</p>
      </section>

      <section className={`${card} space-y-2 px-4 py-3 text-sm`}>
        <h2 className={heading}>{t("maintenance.deployGate")}</h2>
        <More
          text={t(data.deployGate ? "maintenance.deployGateOn" : "maintenance.deployGateOff")}
          className="text-slate-600"
        />
        {admin && (
          <button
            type="button"
            className={quiet}
            disabled={busy}
            onClick={() =>
              void (async () => {
                if (await ask.confirm({ title: t("maintenance.deployGateConfirm") }))
                  void act(() => api("/maintenance/deploy-gate", undefined, "PUT", { on: !data.deployGate }));
              })()
            }
          >
            {t(data.deployGate ? "maintenance.deployGateSwitchOff" : "maintenance.deployGateSwitchOn")}
          </button>
        )}
        {(data.deployGate || data.waitingDeploys.length > 0) && (
          <div>
            <h3 className="font-medium text-slate-800">{t("maintenance.waitingDeploys")}</h3>
            {data.waitingDeploys.length === 0 ? (
              <p className="text-slate-500">{t("maintenance.waitingNone")}</p>
            ) : (
              <ul className="space-y-0.5">
                {data.waitingDeploys.map((d) => (
                  <li key={d.commit}>
                    {t("maintenance.waitingRow", {
                      commit: d.commit.slice(0, 8),
                      subject: d.subject ?? "",
                      at: when(d.requestedAt),
                    })}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </Panel>
  );
}
