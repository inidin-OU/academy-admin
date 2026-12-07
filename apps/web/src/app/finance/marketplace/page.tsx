"use client";

import { Alert, Shell, Title, useData, useMay } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import type { MarketplaceView } from "@/lib/marketplace";
import { TABS } from "./_parts/common";
import { Exceptions } from "./_parts/exceptions";
import { PayoutSettings } from "./_parts/payout-settings";
import { Switch } from "./_parts/switch";
import { StatusLine, TermChanges } from "./_parts/term-changes";

const load = () => api<MarketplaceView>("/marketplace");

/**
 * The marketplace (the portal's Platform → Finanzen → Marktplatz, its ADR 0200 and 0205): the
 * switch with its notice, who sells, what organisations may use, the payout settings and the
 * exceptions per organisation. The platform's administrators change it, finance reads it.
 */
export default function MarketplacePage() {
  return (
    <Shell>
      <MarketplaceBody />
    </Shell>
  );
}

function MarketplaceBody() {
  const { data, setData, error, busy, act } = useData(load);
  const admin = useMay("marketplace.settings");
  const [tab, setTab] = useTab(TABS);
  return (
    <>
      <Title title={t("marketplace.title")} intro={t("marketplace.intro")} />
      <Alert text={error} />
      {data && (
        <>
          <StatusLine view={data} />
          <TermChanges
            view={data}
            admin={admin}
            busy={busy}
            withdraw={(id) => act(() => api<MarketplaceView>(`/marketplace/term-changes/${id}`, undefined, "DELETE"))}
          />
          <Tabs
            tabs={TABS}
            value={tab}
            onPick={setTab}
            label={(k) => t(`marketplace.tabs.${k}` as MessageKey)}
            badge={(k) =>
              k === "exceptions" && data.exceptions.length ? (
                <span className="rounded-full bg-slate-100 px-1.5 text-xs text-slate-600">
                  {data.exceptions.length}
                </span>
              ) : null
            }
          />
          {tab === "overview" && (
            <Panel id="overview">
              <Switch
                view={data}
                admin={admin}
                busy={busy}
                save={(body) => act(() => api<MarketplaceView>("/marketplace", undefined, "PUT", body))}
              />
            </Panel>
          )}
          <PayoutSettings
            tab={tab}
            view={data}
            admin={admin}
            busy={busy}
            save={(body) =>
              act(() => api<MarketplaceView>("/marketplace/payouts", undefined, "PUT", body)).then((v) => {
                if (v) setData(v);
                return v;
              })
            }
          />
          {tab === "exceptions" && (
            <Panel id="exceptions">
              <Exceptions view={data} admin={admin} busy={busy} act={act} />
            </Panel>
          )}
        </>
      )}
    </>
  );
}
