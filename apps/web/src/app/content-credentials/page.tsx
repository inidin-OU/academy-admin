"use client";

import { Alert, Shell, Title, useData, useMay } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { t } from "@/lib/i18n";
import { load } from "./_parts/model";
import { useRefresh } from "./_parts/use-refresh";
import { Certificate } from "./_parts/certificate";
import { LogSection } from "./_parts/log";
import { SelfTest } from "./_parts/self-test";
import { SettingsForm } from "./_parts/settings-form";
import { Status } from "./_parts/status";

const TABS = ["status", "settings", "certificate", "log"] as const;
type Tab = (typeof TABS)[number];

/**
 * How the portal signs AI media (Content Credentials, C2PA; the portal's ADR 0364): the mode, the
 * key service and the access to it, the certificate for the key, time-stamps. What is set, what the
 * portal made of it, and, for the platform's admins, changing it. No signing key is entered here.
 * One part at a time: status, settings, certificate and log as tabs.
 */
export default function ContentCredentialsPage() {
  return (
    <Shell>
      <Body />
    </Shell>
  );
}

function Body() {
  const { data, error, busy, act, reload } = useData(load);
  useRefresh(reload);
  const admin = useMay("contentCredentials");
  const [picked, pick] = useTab(TABS);
  // Settings and the certificate are the admins' alone: the others see the status and the log.
  const tabs: readonly Tab[] = admin ? TABS : ["status", "log"];
  const tab: Tab = tabs.includes(picked) ? picked : "status";
  const c = data ?? null;
  return (
    <>
      <Title
        title={t("contentCredentials.title")}
        intro={t("contentCredentials.intro")}
        meta={c && t(`contentCredentials.modes.${c.mode}`)}
      />
      <Alert text={error} />
      <Tabs tabs={tabs} value={tab} onPick={pick} label={(k) => t(`contentCredentials.tabs.${k}`)} />

      {tab === "status" && (
        <Panel id="status">
          <Status c={c} />
          {c ? <SelfTest c={c} admin={admin} busy={busy} act={act} /> : null}
          {!admin && <p className="text-sm text-slate-600">{t("contentCredentials.adminsOnly")}</p>}
        </Panel>
      )}
      {tab === "settings" && admin && (
        <Panel id="settings">
          <SettingsForm key={c?.updatedAt ?? "none"} c={c} busy={busy} act={act} />
        </Panel>
      )}
      {tab === "certificate" && admin && (
        <Panel id="certificate">
          <Certificate c={c} busy={busy} act={act} reload={reload} />
        </Panel>
      )}
      {tab === "log" && (
        <Panel id="log">
          <LogSection />
        </Panel>
      )}
    </>
  );
}
