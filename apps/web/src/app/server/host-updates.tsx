"use client";

/**
 * A server's updates on its card (ADR 0027): the updates apt offers there, those from a security origin first,
 * whether a restart is due, and docker, containerd and gVisor where they run. Folded to one line. A server whose
 * probe writes no package facts yet says how to change that.
 */
import { Fold } from "@/components/fold";
import { when } from "@/components/shell";
import { t } from "@/lib/i18n";
import type { Host } from "./model";

/** The updates part of one server's card. */
export function HostUpdates({ h }: { h: Host }) {
  const u = h.updates;
  if (!u) {
    if (!h.reachable) return null;
    return <p className="text-xs text-amber-800">{t("server.updates.noFacts")}</p>;
  }
  const tone = u.security > 0 ? "danger" : u.all > 0 || u.rebootRequired ? "warn" : "default";
  const meta = [
    t("server.updates.meta", { security: u.security, all: u.all }),
    ...(u.rebootRequired ? [t("server.updates.reboot")] : []),
  ].join(" · ");
  return (
    <Fold title={t("server.updates.title")} tone={tone} meta={meta}>
      <p className="text-xs text-slate-500">{t("server.updates.reported", { at: when(u.reportedAt) })}</p>
      {u.components.length > 0 && (
        <p className="mt-1 text-xs text-slate-600">
          {t("server.updates.components")} {u.components.map((c) => `${c.name} ${c.version}`).join(" · ")}
        </p>
      )}
      {u.list.length === 0 ? (
        <p className="mt-1 text-xs text-emerald-700">{t("server.updates.none")}</p>
      ) : (
        <table className="mt-1 w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500">
              <th className="py-1 font-normal">{t("server.updates.package")}</th>
              <th className="py-1 font-normal">{t("server.updates.versions")}</th>
              <th className="py-1 font-normal">{t("server.updates.origin")}</th>
            </tr>
          </thead>
          <tbody>
            {u.list.map((x) => (
              <tr key={x.package} className="border-t border-slate-100 align-top">
                <td className="py-1 font-mono">
                  {x.package}
                  {x.source !== x.package && <span className="text-slate-400"> ({x.source})</span>}
                </td>
                <td className="py-1 font-mono">
                  {x.installed || t("server.updates.new")} → {x.candidate}
                </td>
                <td className={`py-1 ${x.security ? "font-semibold text-red-700" : "text-slate-600"}`}>
                  {x.security ? t("server.updates.security") : x.origin}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {u.all > u.list.length && (
        <p className="mt-1 text-xs text-slate-500">{t("server.updates.more", { count: u.all - u.list.length })}</p>
      )}
      <p className="mt-2 text-xs text-slate-500">{t("server.updates.how")}</p>
    </Fold>
  );
}
