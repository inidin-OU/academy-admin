"use client";

import { Shell, Title } from "@/components/shell";
import { Tabs, useTab } from "@/components/tabs";
import { t } from "@/lib/i18n";
import { LIVE_TABS } from "@/lib/menu";
import { RelayNodes } from "./relay-nodes";
import { RtcTargets } from "./rtc-targets";

/**
 * The servers of ours that carry live connections (the console's ADR 0010), a tab each: the relay nodes, which hold a
 * browser's live conversation with an AI provider, and the RTC targets (media servers, TURN) the live sessions use.
 */
export default function LivePage() {
  return (
    <Shell>
      <LiveBody />
    </Shell>
  );
}

function LiveBody() {
  const [tab, setTab] = useTab(LIVE_TABS);
  return (
    <>
      <Title title={t("live.title")} intro={t("live.intro")} />
      <Tabs tabs={LIVE_TABS} value={tab} onPick={setTab} label={(k) => t(`live.tabs.${k}`)} />
      {tab === "relay" && <RelayNodes />}
      {tab === "rtc" && <RtcTargets />}
    </>
  );
}
