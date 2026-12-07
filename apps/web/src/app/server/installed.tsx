"use client";

import { useMemo, useState } from "react";
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { Alert, field, heading, useData, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

/*
 * What is installed where (ADR 0012): each server's applications with their production packages and the
 * components their update put there, and each lab node's images with the packages of each built version.
 * Only names and versions; reported by the updates and the nodes, never typed in here.
 */

interface Item {
  kind: "package" | "component";
  ecosystem: string;
  name: string;
  version: string;
}
interface ServerEntry {
  host: string;
  app: "portal" | "admin" | "site";
  commit: string | null;
  recordedAt: string;
  items: Item[];
}
interface LabEntry {
  nodeId: string;
  node: string | null;
  image: string;
  title: string;
  organisation: boolean;
  version: number;
  active: boolean;
  recordedAt: string;
  items: Item[];
}
interface Inventory {
  servers: ServerEntry[];
  labs: LabEntry[];
}

const load = () => api<Inventory>("/server/inventory");
/** At most this many lines of a list at once; the filter finds the rest. */
const SHOWN = 200;

/** "npm 812 · Debian 143": how many packages of each ecosystem. */
const counts = (items: Item[]) => {
  const by = new Map<string, number>();
  for (const i of items) if (i.kind === "package") by.set(i.ecosystem, (by.get(i.ecosystem) ?? 0) + 1);
  return [...by].map(([e, n]) => `${e} ${n}`).join(" · ");
};

function Items({ items }: { items: Item[] }) {
  const [filter, setFilter] = useState("");
  const components = items.filter((i) => i.kind === "component");
  const packages = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const all = items.filter((i) => i.kind === "package");
    return f ? all.filter((i) => `${i.ecosystem} ${i.name} ${i.version}`.toLowerCase().includes(f)) : all;
  }, [items, filter]);
  return (
    <div className="space-y-3 text-sm">
      {components.length > 0 && (
        <div>
          <h4 className="font-medium">{t("server.installed.components")}</h4>
          <ul className="mt-1 flex flex-wrap gap-2">
            {components.map((c) => (
              <li key={c.name} className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs">
                {c.name} {c.version}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <h4 className="font-medium">{t("server.installed.packages")}</h4>
        <input
          className={`${field} mt-1 w-full max-w-sm`}
          type="search"
          aria-label={t("server.installed.filter")}
          placeholder={t("server.installed.filterPlaceholder")}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {packages.length === 0 ? (
          <p className="mt-2 text-slate-500">{t("server.installed.noMatch")}</p>
        ) : (
          <table className="mt-2 w-full text-left font-mono text-xs">
            <thead className="text-slate-500">
              <tr>
                <th className="py-1 pr-3 font-normal">{t("server.installed.ecosystem")}</th>
                <th className="py-1 pr-3 font-normal">{t("server.installed.name")}</th>
                <th className="py-1 font-normal">{t("server.installed.version")}</th>
              </tr>
            </thead>
            <tbody>
              {packages.slice(0, SHOWN).map((p) => (
                <tr key={`${p.ecosystem}:${p.name}@${p.version}`} className="border-t border-slate-100">
                  <td className="py-0.5 pr-3">{p.ecosystem}</td>
                  <td className="break-all py-0.5 pr-3">{p.name}</td>
                  <td className="break-all py-0.5">{p.version}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {packages.length > SHOWN && (
          <p className="mt-1 text-xs text-slate-500">
            {t("server.installed.more", { shown: SHOWN, count: packages.length })}
          </p>
        )}
      </div>
    </div>
  );
}

/** The tab Installed of the server page. */
export function Installed() {
  const { data, error } = useData(load);
  return (
    <div className="space-y-6">
      <More text={t("server.installed.intro")} className="text-sm text-slate-500" />
      <Alert text={error} />
      {data && (
        <>
          <section>
            <h2 className={heading}>{t("server.installed.servers")}</h2>
            {data.servers.length === 0 ? (
              <p className="text-sm text-slate-500">{t("server.installed.noServers")}</p>
            ) : (
              <ul className="space-y-2">
                {data.servers.map((s) => (
                  <li key={`${s.host}:${s.app}`}>
                    <Fold
                      card
                      title={`${s.host} · ${t(`server.installed.apps.${s.app}` as MessageKey)}`}
                      meta={[
                        counts(s.items),
                        s.commit ? s.commit.slice(0, 8) : null,
                        t("server.installed.recorded", { at: when(s.recordedAt) }),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    >
                      <Items items={s.items} />
                    </Fold>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h2 className={heading}>{t("server.installed.labs")}</h2>
            {data.labs.length === 0 ? (
              <p className="text-sm text-slate-500">{t("server.installed.noLabs")}</p>
            ) : (
              <ul className="space-y-2">
                {data.labs.map((l) => (
                  <li key={`${l.nodeId}:${l.image}:${l.version}`}>
                    <Fold
                      card
                      title={`${l.node ?? l.nodeId.slice(0, 8)} · ${l.title} v${l.version}`}
                      meta={[
                        t(l.active ? "server.installed.active" : "server.installed.older"),
                        l.organisation ? t("server.installed.organisation") : null,
                        counts(l.items),
                        t("server.installed.recorded", { at: when(l.recordedAt) }),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    >
                      <Items items={l.items} />
                    </Fold>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
