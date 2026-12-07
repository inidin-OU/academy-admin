"use client";

import { useState } from "react";
import { Alert, button, card, field, heading, Shell, Title, useData, useMe, when } from "@/components/shell";
import { ConfirmAgain } from "@/components/confirm-again";
import { CopyLine } from "@/components/copy-line";
import { FormDialog, useDialog } from "@/components/dialog";
import { Count, ListToolbar, matches, More, Rows, SummaryRow } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { RoleChips, RolePicker, StateBadge, type Member } from "@/components/team";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import type { RoleRights } from "@/lib/logs";

const load = () =>
  Promise.all([api<{ team: Member[] }>("/team"), api<{ roles: RoleRights[] }>("/team/roles")]).then(([a, b]) => ({
    team: a.team,
    roles: b.roles,
  }));
// Everyone sees the Overview: the table leaves it out.
const areas = (list: string[], extra: string[] = []) => {
  const all = [...list.filter((a) => a !== "overview").map((a) => t(`areas.${a}` as MessageKey)), ...extra];
  return all.length ? all.join(", ") : "—";
};
const TABS = ["members", "roles"] as const;

/**
 * The platform team: who works in the console, with their roles (global administrators change it,
 * auditors read it), adding someone (in a dialog), and what each role may do. Each member's own page
 * has their roles, their sign-in and what they did; the console's whole log is in the Logs area.
 */
export default function TeamPage() {
  return (
    <Shell>
      <TeamBody />
    </Shell>
  );
}

function TeamBody() {
  const { staff } = useMe();
  const admin = staff.roles.includes("admin");
  const { data, error, reload } = useData(load);
  const [tab, setTab] = useTab(TABS);
  const [q, setQ] = useState("");
  const adding = useDialog();
  const [roles, setRoles] = useState<string[]>([]);

  const shown = data?.team.filter((m) => matches(q, m.name, m.email)) ?? [];
  return (
    <>
      <Title
        title={t("team.title")}
        intro={t("team.intro")}
        actions={
          admin && (
            <button
              type="button"
              className={button}
              onClick={() => {
                setRoles([]);
                adding.show();
              }}
            >
              {t("team.add")}
            </button>
          )
        }
      />
      <Alert text={error} />

      {admin && (
        <FormDialog
          {...adding.props}
          title={t("team.add")}
          description={t("team.addIntro")}
          size="lg"
          submitLabel={t("team.addButton")}
          disabled={roles.length === 0}
          onSubmit={async (f) => {
            const email = String(f.get("email") ?? "").trim(),
              name = String(f.get("name") ?? "").trim();
            const r = await api<{ startPassword: string }>("/team", { email, name, roles });
            setRoles([]);
            await reload();
            // A start password, shown once: it stays in the dialog until Done.
            return (
              <div role="status" className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
                <p>{t("team.startPassword", { email })}</p>
                <CopyLine value={r.startPassword} label={t("login.password")} large />
              </div>
            );
          }}
        >
          <ConfirmAgain hint={t("team.confirmHint")} mode="nested" />
          <div className="flex flex-wrap gap-3">
            <label className="grid min-w-56 flex-1 gap-1">
              {t("team.name")}
              <input className={field} name="name" required maxLength={200} autoComplete="off" />
            </label>
            <label className="grid min-w-56 flex-1 gap-1">
              {t("team.email")}
              <input className={field} name="email" type="email" required maxLength={254} autoComplete="off" />
            </label>
          </div>
          <p className="font-medium text-slate-700">{t("team.pickRoles")}</p>
          <RolePicker value={roles} onChange={setRoles} />
        </FormDialog>
      )}

      {data && (
        <>
          <Tabs
            tabs={TABS}
            value={tab}
            onPick={setTab}
            label={(k) => t(`team.tabs.${k}`)}
            badge={(k) => (k === "members" ? <Count n={data.team.length} /> : null)}
          />
          {tab === "members" && (
            <Panel id="members">
              <ListToolbar
                search={{ value: q, onChange: setQ, placeholder: t("team.find") }}
                count={q ? shown.length : undefined}
              />
              <Rows empty={t("ui.none")}>
                {shown.map((m) => (
                  <SummaryRow
                    key={m.id}
                    href={`/team/${m.id}`}
                    title={
                      <>
                        {m.name}
                        {m.id === staff.id && <span className="font-normal text-slate-400"> ({t("team.you")})</span>}
                      </>
                    }
                    badges={
                      <>
                        <StateBadge m={m} />
                        <RoleChips roles={m.roles} />
                      </>
                    }
                    meta={[
                      m.email,
                      m.lastLoginAt ? t("team.lastLogin", { at: when(m.lastLoginAt) }) : t("team.never"),
                      m.passkeys === 1 ? t("team.onePasskey") : t("team.passkeys", { count: m.passkeys }),
                    ].join(" · ")}
                  />
                ))}
              </Rows>
            </Panel>
          )}
          {tab === "roles" && (
            <Panel id="roles">
              <div>
                <h2 className={heading}>{t("team.rolesTitle")}</h2>
                <More text={t("team.rolesIntro")} />
              </div>
              <div className={`${card} overflow-x-auto`}>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-slate-500">
                    <tr>
                      <th className="px-3 py-2">{t("team.roles")}</th>
                      <th className="px-3 py-2">{t("team.actsIn")}</th>
                      <th className="px-3 py-2">{t("team.reads")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.roles.map((r) => (
                      <tr key={r.role} className="border-t border-slate-100 align-top">
                        <td className="w-2/5 px-3 py-2">
                          <p className="font-medium">{t(`roles.${r.role}` as MessageKey)}</p>
                          <p className="text-xs text-slate-500">{t(`roleHints.${r.role}` as MessageKey)}</p>
                        </td>
                        <td className="px-3 py-2">
                          {areas(
                            r.writes,
                            r.reviewsKits && !r.writes.includes("courses") ? [t("team.reviewsKits")] : [],
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {areas(r.reads)}
                          {r.watches && <p className="text-xs text-slate-500">{t("team.watches")}</p>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </>
      )}
    </>
  );
}
