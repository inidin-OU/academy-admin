"use client";

import { Alert, card, Shell, Title, useData } from "@/components/shell";
import { Count } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

interface Ages {
  kinds: { kind: string; creatable: boolean; ageGroups: string[] }[];
  platformAgeGroups: string[];
  ageGroups: { key: string; minAge: number; maxAge: number | null; minor: boolean }[];
  engagements: { key: string; minAge: number; kinds: string[] }[];
}
const load = () => api<Ages>("/age-groups");
const TABS = ["groups", "kinds", "engagements"] as const;

/** The age definitions the portal works with, one tab each: age groups, which kinds of organisation have them, engagements. */
export default function AgeGroupsPage() {
  return (
    <Shell>
      <AgeGroupsBody />
    </Shell>
  );
}

function AgeGroupsBody() {
  const { data, error } = useData(load);
  const [tab, setTab] = useTab(TABS);
  const cell = "px-3 py-1.5";
  return (
    <>
      <Title title={t("ageGroups.title")} intro={t("ageGroups.intro")} />
      <Alert text={error} />
      {data && (
        <>
          <Tabs
            tabs={TABS}
            value={tab}
            onPick={setTab}
            label={(k) => t(`ageGroups.${k}`)}
            badge={(k) => (
              <Count
                n={k === "groups" ? data.ageGroups.length : k === "kinds" ? data.kinds.length : data.engagements.length}
              />
            )}
          />
          {tab === "groups" && (
            <Panel id="groups">
              <table className={`${card} w-full overflow-hidden text-sm`}>
                <thead className="bg-slate-50 text-left text-slate-500">
                  <tr>
                    <th className={cell}>{t("ageGroups.key")}</th>
                    <th className={cell}>{t("ageGroups.ages")}</th>
                    <th className={cell}>{t("ageGroups.minor")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.ageGroups.map((g) => (
                    <tr key={g.key} className="border-t border-slate-100">
                      <td className={`${cell} font-mono text-xs`}>{g.key}</td>
                      <td className={cell}>{g.maxAge === null ? `${g.minAge}+` : `${g.minAge}–${g.maxAge}`}</td>
                      <td className={cell}>{g.minor ? t("ageGroups.yes") : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          )}
          {tab === "kinds" && (
            <Panel id="kinds">
              <table className={`${card} w-full overflow-hidden text-sm`}>
                <thead className="bg-slate-50 text-left text-slate-500">
                  <tr>
                    <th className={cell}>{t("ageGroups.kind")}</th>
                    <th className={cell}>{t("ageGroups.groups")}</th>
                    <th className={cell}>{t("ageGroups.creatable")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.kinds.map((k) => (
                    <tr key={k.kind} className="border-t border-slate-100">
                      <td className={`${cell} font-mono text-xs`}>{k.kind}</td>
                      <td className={cell}>{k.ageGroups.join(", ")}</td>
                      <td className={cell}>{k.creatable ? t("ageGroups.yes") : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          )}
          {tab === "engagements" && (
            <Panel id="engagements">
              <table className={`${card} w-full overflow-hidden text-sm`}>
                <thead className="bg-slate-50 text-left text-slate-500">
                  <tr>
                    <th className={cell}>{t("ageGroups.key")}</th>
                    <th className={cell}>{t("ageGroups.from")}</th>
                    <th className={cell}>{t("ageGroups.kind")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.engagements.map((e) => (
                    <tr key={e.key} className="border-t border-slate-100">
                      <td className={`${cell} font-mono text-xs`}>{e.key}</td>
                      <td className={cell}>{e.minAge}</td>
                      <td className={cell}>{e.kinds.join(", ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          )}
        </>
      )}
    </>
  );
}
