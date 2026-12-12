"use client";

/**
 * One server on Server → Updates (ADR 0029): its helper, the updates apt offers with the open findings about them,
 * the preview and installing exactly it, restarting chosen services or the server, and its last orders. On the
 * database server the restarts wait for the maintenance window's lock (the API refuses them otherwise too).
 */
import { useEffect, useState } from "react";
import { Fold } from "@/components/fold";
import { button, danger, quiet, when } from "@/components/shell";
import { t } from "@/lib/i18n";
import { foldId, freshPreview, open, sendOrder, type Order, type UpdateServer } from "./update-model";
import { LabNodeBar } from "./update-lab";
import { OrderList, type Pending } from "./update-orders";

interface Props {
  s: UpdateServer;
  write: boolean;
  busy: boolean;
  maintenanceLocked: boolean;
  /** Runs an order through the page's useData (its error shows on the page; the list reloads). */
  act: (fn: () => Promise<unknown>) => Promise<unknown>;
  /** Asks for the confirming dialog. */
  confirm: (p: Pending) => void;
}

/** What the parts of one server share: may an order go now, and how a confirmed one is asked for. */
interface Part {
  s: UpdateServer;
  may: boolean;
  ask: (text: string, body: Record<string, unknown>) => void;
}

/** The source packages the address's hash names to pick (#updates/upd-<address>/fix-<source>, from a finding). */
function fixFromHash(address: string): string[] {
  const parts = decodeURIComponent(window.location.hash.slice(1)).split("/");
  return parts.includes(foldId(address)) ? parts.filter((p) => p.startsWith("fix-")).map((p) => p.slice(4)) : [];
}

/** A set with one key added or taken away. */
function toggled(set: Set<string>, k: string): Set<string> {
  const n = new Set(set);
  if (n.has(k)) n.delete(k);
  else n.add(k);
  return n;
}

/** One server's part of the tab. */
export function UpdateServerFold({ s, write, busy, maintenanceLocked, act, confirm }: Props) {
  const security = s.updates.filter((u) => u.security).length;
  const may = write && !busy && !s.orders.some(open);
  const ask = (text: string, body: Record<string, unknown>) =>
    confirm({ text, send: () => act(() => sendOrder({ address: s.address, ...body } as never)) });
  const preview = freshPreview(s);
  return (
    <Fold
      id={foldId(s.address)}
      title={`${s.host} (${s.address})`}
      tone={security > 0 ? "danger" : s.updates.length > 0 || s.rebootRequired ? "warn" : "default"}
      meta={[
        t("serverUpdates.meta", { count: s.updates.length, security }),
        ...(s.findings.length ? [t("serverUpdates.findings", { count: s.findings.length })] : []),
      ].join(" · ")}
    >
      <p className={`text-xs ${s.listening ? "text-slate-500" : "text-amber-800"}`}>
        {s.helperSeenAt
          ? t(s.listening ? "serverUpdates.helper.listening" : "serverUpdates.helper.silent", {
              at: when(s.helperSeenAt),
            })
          : t("serverUpdates.helper.missing")}
      </p>
      {s.labNode && <LabNodeBar node={s.labNode} busy={busy} act={act} />}
      {s.updates.length > 0 && <Packages s={s} may={may} write={write} act={act} />}
      {preview && <Preview s={s} may={may} ask={ask} write={write} preview={preview} />}
      {write && <Services s={s} may={may} ask={ask} held={s.roles.includes("db") && !maintenanceLocked} />}
      <section className="mt-3">
        <h3 className="text-sm font-semibold">{t("serverUpdates.orders")}</h3>
        <OrderList orders={s.orders} />
      </section>
    </Fold>
  );
}

/** The updates offered, to pick, and the preview of those picked. */
function Packages({ s, may, write, act }: Omit<Part, "ask"> & { write: boolean; act: Props["act"] }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  useEffect(() => {
    const fix = fixFromHash(s.address);
    if (fix.length) setPicked(new Set(s.updates.filter((u) => fix.includes(u.source)).map((u) => u.package)));
  }, [s.address, s.updates]);
  const simulate = () =>
    act(() =>
      sendOrder({
        action: "simulate",
        address: s.address,
        packages: s.updates.filter((u) => picked.has(u.package)).map((u) => `${u.package}=${u.candidate}`),
      }),
    );
  return (
    <section className="mt-2">
      <h3 className="text-sm font-semibold">{t("serverUpdates.packages")}</h3>
      <table className="mt-1 w-full text-xs">
        <tbody>
          {s.updates.map((u) => (
            <tr key={u.package} className="border-t border-slate-100 align-top">
              <td className="py-1 pr-2">
                <input
                  type="checkbox"
                  aria-label={`${t("serverUpdates.pick")} ${u.package}`}
                  checked={picked.has(u.package)}
                  disabled={!write}
                  onChange={() => setPicked(toggled(picked, u.package))}
                />
              </td>
              <td className="py-1 font-mono">{u.package}</td>
              <td className="py-1 font-mono">
                {u.installed || t("server.updates.new")} → {u.candidate}
              </td>
              <td className={`py-1 ${u.security ? "font-semibold text-red-700" : "text-slate-600"}`}>
                {u.security ? t("server.updates.security") : u.origin}
                {s.findings
                  .filter((f) => f.source === u.source)
                  .map((f) => ` · ${f.advisory}`)
                  .join("")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {write && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={quiet}
            onClick={() => setPicked(new Set(s.updates.filter((u) => u.security).map((u) => u.package)))}
          >
            {t("serverUpdates.pickSecurity")}
          </button>
          <button type="button" className={quiet} onClick={() => setPicked(new Set())}>
            {t("serverUpdates.pickNone")}
          </button>
          <button type="button" className={button} disabled={!may || picked.size === 0} onClick={() => void simulate()}>
            {t("serverUpdates.preview")}
          </button>
          <span className="text-xs text-slate-500">{t("serverUpdates.previewHint")}</span>
        </div>
      )}
    </section>
  );
}

/** A fresh preview's plan, and installing exactly it. */
function Preview({ s, may, ask, write, preview }: Part & { write: boolean; preview: Order }) {
  return (
    <section className="mt-3 rounded-lg bg-slate-50 p-2">
      <h3 className="text-sm font-semibold">{t("serverUpdates.plan")}</h3>
      {preview.changes.length === 0 ? (
        <p className="text-xs text-slate-600">{t("serverUpdates.planEmpty")}</p>
      ) : (
        <ul className="mt-1 font-mono text-xs">
          {preview.changes.map((c) => (
            <li key={c.name}>
              {c.name} {c.installed} → {c.new} <span className="text-slate-500">({c.origin})</span>
            </li>
          ))}
        </ul>
      )}
      {write && preview.changes.length > 0 && (
        <button
          type="button"
          className={`${danger} mt-2`}
          disabled={!may}
          onClick={() =>
            ask(t("serverUpdates.confirm.upgrade", { count: preview.changes.length, host: s.host }), {
              action: "upgrade",
              preview: preview.id,
            })
          }
        >
          {t("serverUpdates.install")}
        </button>
      )}
      <p className="mt-1 text-xs text-slate-500">{t("serverUpdates.installHint", { host: s.host })}</p>
    </section>
  );
}

/** The server's services to restart, and restarting the server; held on the database server outside the lock. */
function Services({ s, may, ask, held }: Part & { held: boolean }) {
  const [units, setUnits] = useState<Set<string>>(new Set());
  return (
    <section className="mt-3">
      <h3 className="text-sm font-semibold">{t("serverUpdates.services")}</h3>
      {s.rebootRequired && <p className="text-xs text-amber-800">{t("serverUpdates.rebootDue")}</p>}
      {held && <p className="text-xs text-amber-800">{t("serverUpdates.needsMaintenance")}</p>}
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {s.services.map((u) => (
          <label key={u} className="inline-flex items-center gap-1 font-mono">
            <input type="checkbox" checked={units.has(u)} onChange={() => setUnits(toggled(units, u))} />
            {u}
          </label>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          className={quiet}
          disabled={!may || held || units.size === 0}
          onClick={() =>
            ask(t("serverUpdates.confirm.restart", { units: [...units].join(", "), host: s.host }), {
              action: "restart",
              units: [...units],
            })
          }
        >
          {t("serverUpdates.restartServices")}
        </button>
        <button
          type="button"
          className={danger}
          disabled={!may || held}
          onClick={() => ask(t("serverUpdates.confirm.reboot", { host: s.host }), { action: "reboot" })}
        >
          {t("serverUpdates.reboot")}
        </button>
      </div>
    </section>
  );
}
