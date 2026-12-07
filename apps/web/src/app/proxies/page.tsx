"use client";

/** Proxy configuration, routing areas and recent usage. */

import { useState } from "react";
import {
  Alert,
  button,
  card,
  field,
  heading,
  number,
  quiet,
  Shell,
  Title,
  useMay,
  useData,
  when,
} from "@/components/shell";
import { FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { Count, Rows, SummaryRow } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { PROXY_TABS } from "@/lib/menu";

const AREAS = ["commons", "materials", "previews"] as const;
interface Proxy {
  id: string;
  name: string;
  enabled: boolean;
  host: string;
  monthlyRequests: number;
  usedThisMonth: number;
}
interface Use {
  at: string;
  area: string;
  proxy: string | null;
  host: string;
  url: string;
  reason: string;
  outcome: string;
}
interface Proxies {
  proxies: Proxy[];
  areas: string[];
  recent: Use[];
}
const load = () => api<{ proxies: Proxies }>("/proxies").then((r) => r.proxies);

/** The platform's proxies for sites that block the server's address: their order, budgets, areas and uses. */
export default function ProxiesPage() {
  return (
    <Shell>
      <ProxiesBody />
    </Shell>
  );
}

function proxyCheckResult(check: { ok: boolean; detail: string } | null) {
  return (
    check && (
      <p
        role="status"
        className={`rounded-lg px-3 py-2 text-sm ${check.ok ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}
      >
        {t(check.ok ? "proxies.checkOk" : "proxies.checkFailed", { detail: check.detail })}
      </p>
    )
  );
}

function ProxiesBody() {
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("proxies");
  const [tab, setTab] = useTab(PROXY_TABS);
  const [check, setCheck] = useState<{ ok: boolean; detail: string } | null>(null);
  // "new", or the proxy to change.
  const edit = useDialog<Proxy | "new">();
  const ask = useConfirm();

  function move(i: number, by: -1 | 1) {
    const ids = data!.proxies.map((p) => p.id);
    [ids[i], ids[i + by]] = [ids[i + by]!, ids[i]!];
    void act(() => api("/proxies/order", undefined, "PUT", { ids }));
  }
  function area(key: string, on: boolean) {
    const areas = on ? [...data!.areas, key] : data!.areas.filter((a) => a !== key);
    void act(() => api("/proxies/areas", undefined, "PUT", { areas }));
  }
  async function remove(p: Proxy) {
    if (
      !(await ask.confirm({
        title: t("proxies.remove"),
        body: t("proxies.removeConfirm", { name: p.name }),
        confirmLabel: t("proxies.remove"),
        danger: true,
      }))
    )
      return;
    edit.close();
    void act(() => api(`/proxies/${p.id}`, undefined, "DELETE"));
  }

  if (!data)
    return (
      <>
        <Title title={t("proxies.title")} />
        <Alert text={error} />
      </>
    );
  const cell = "px-3 py-1.5 align-top";
  const p = edit.value === "new" ? undefined : (edit.value ?? undefined);
  return (
    <>
      <Title title={t("proxies.title")} intro={t("proxies.intro")} />
      <Alert text={error} />
      {proxyCheckResult(check)}
      <Tabs
        tabs={PROXY_TABS}
        value={tab}
        onPick={setTab}
        label={(k) => t(`proxies.tabs.${k}`)}
        badge={(k) =>
          k === "proxies" ? <Count n={data.proxies.length} /> : k === "areas" ? <Count n={data.areas.length} /> : null
        }
      />

      {tab === "proxies" && (
        <Panel id="proxies">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900">{t("proxies.list")}</h2>
            {write && (
              <button type="button" className={button} onClick={() => edit.show("new")}>
                + {t("proxies.addOne")}
              </button>
            )}
          </div>
          <Rows empty={t("proxies.none")}>
            {data.proxies.map((x, i) => (
              <SummaryRow
                key={x.id}
                title={x.name}
                onOpen={() => edit.show(x)}
                badges={
                  <span
                    className={`rounded px-1.5 py-0.5 text-xs ${x.enabled ? "bg-emerald-100 text-emerald-900" : "bg-slate-100"}`}
                  >
                    {t(x.enabled ? "proxies.enabled" : "proxies.off")}
                  </span>
                }
                meta={
                  <>
                    <span className="font-mono">{x.host}</span> ·{" "}
                    <span className="tabular-nums">
                      {t("proxies.used", {
                        used: number.format(x.usedThisMonth),
                        max: number.format(x.monthlyRequests),
                      })}
                    </span>
                  </>
                }
                aside={
                  <>
                    <button
                      type="button"
                      className={quiet}
                      disabled={!write || busy || i === 0}
                      onClick={() => move(i, -1)}
                      aria-label={t("proxies.up")}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className={quiet}
                      disabled={!write || busy || i === data.proxies.length - 1}
                      onClick={() => move(i, 1)}
                      aria-label={t("proxies.down")}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className={quiet}
                      disabled={!write || busy}
                      onClick={() => {
                        setCheck(null);
                        void act(() => api<{ ok: boolean; detail: string }>(`/proxies/${x.id}/check`, {})).then((r) => {
                          if (r) setCheck(r);
                        });
                      }}
                    >
                      {t("proxies.check")}
                    </button>
                    <button type="button" className={quiet} onClick={() => edit.show(x)}>
                      {t("ui.edit")}
                    </button>
                  </>
                }
              />
            ))}
          </Rows>
        </Panel>
      )}

      {tab === "areas" && proxyAreas(data, write, busy, area)}

      {tab === "recent" && recentProxyUse(data, cell)}

      {/* Adding a proxy (it starts switched on), or changing one; removing it is here too. */}
      <FormDialog
        {...edit.props}
        size="lg"
        title={p ? t("proxies.editTitle", { name: p.name }) : t("proxies.addOne")}
        submitLabel={p ? t("proxies.save") : t("proxies.add")}
        disabled={!write}
        footerStart={
          p &&
          write && (
            <button type="button" className={quiet} onClick={() => void remove(p)}>
              {t("proxies.remove")}
            </button>
          )
        }
        onSubmit={async (f) => {
          const url = String(f.get("url") ?? "").trim();
          if (p)
            await api(`/proxies/${p.id}`, undefined, "PUT", {
              name: String(f.get("name")),
              enabled: f.get("enabled") === "on",
              monthlyRequests: Number(f.get("monthlyRequests")),
              ...(url ? { url } : {}),
            });
          else
            await api("/proxies", {
              name: String(f.get("name")),
              url,
              monthlyRequests: Number(f.get("monthlyRequests")),
              enabled: true,
            });
          await reload();
        }}
      >
        {edit.open && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1">
              {t("proxies.name")}
              <input className={field} name="name" required maxLength={80} defaultValue={p?.name} disabled={!write} />
            </label>
            <label className="grid gap-1">
              {t("proxies.monthly")}
              <input
                className={`${field} w-32`}
                name="monthlyRequests"
                type="number"
                min={1}
                max={1000000}
                defaultValue={p?.monthlyRequests ?? 2000}
                required
                disabled={!write}
              />
            </label>
            <label className="grid gap-1 sm:col-span-2">
              {t("proxies.address")} {p && <span className="font-mono text-xs text-slate-500">{p.host}</span>}
              {p ? (
                <input
                  className={field}
                  name="url"
                  placeholder={t("proxies.addressKept")}
                  disabled={!write}
                  autoComplete="off"
                />
              ) : (
                <input
                  className={field}
                  name="url"
                  required
                  placeholder="http://user:password@host:port"
                  autoComplete="off"
                />
              )}
              {!p && <span className="text-slate-500">{t("proxies.addressHint")}</span>}
            </label>
            {p && (
              <label className="flex items-center gap-2 sm:col-span-2">
                <input type="checkbox" name="enabled" defaultChecked={p.enabled} disabled={!write} />
                {t("proxies.enabled")}
              </label>
            )}
          </div>
        )}
      </FormDialog>
      {ask.element}
    </>
  );
}

function proxyAreas(data: Proxies, write: boolean, busy: boolean, area: (key: string, on: boolean) => void) {
  return (
    <Panel id="areas">
      <section className={`${card} space-y-2 px-4 py-3 text-sm`}>
        <h2 className={heading}>{t("proxies.areas")}</h2>
        {AREAS.map((a) => (
          <label key={a} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={data.areas.includes(a)}
              disabled={!write || busy}
              onChange={(e) => area(a, e.target.checked)}
            />
            {t(`proxies.areaNames.${a}` as MessageKey)}
          </label>
        ))}
      </section>
    </Panel>
  );
}

function recentProxyUse(data: Proxies, cell: string) {
  return (
    <Panel id="recent">
      <h2 className="font-semibold text-slate-900">{t("proxies.recent")}</h2>
      {data.recent.length === 0 ? (
        <p className="text-sm text-slate-500">{t("proxies.noUses")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className={`${card} w-full text-sm`}>
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className={cell}>{t("proxies.at")}</th>
                <th className={cell}>{t("proxies.area")}</th>
                <th className={cell}>{t("proxies.proxy")}</th>
                <th className={cell}>{t("proxies.url")}</th>
                <th className={cell}>{t("proxies.reason")}</th>
                <th className={cell}>{t("proxies.outcome")}</th>
              </tr>
            </thead>
            <tbody>
              {data.recent.map((u, i) => (
                <tr key={i} className="border-t border-slate-100">
                  <td className={`${cell} whitespace-nowrap`}>{when(u.at)}</td>
                  <td className={cell}>{t(`proxies.areaNames.${u.area}` as MessageKey)}</td>
                  <td className={cell}>{u.proxy ?? <span className="text-slate-400">{t("proxies.removed")}</span>}</td>
                  <td className={`${cell} max-w-xs break-all`}>{u.url}</td>
                  <td className={cell}>{u.reason}</td>
                  <td className={`${cell} max-w-xs break-words`}>{u.outcome}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
