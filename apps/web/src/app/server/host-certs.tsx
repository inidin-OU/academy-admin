"use client";

/**
 * A server's certificates on its card (ADR 0031): each one its probe names with its end, marked when fewer than 14
 * days are left, and a note when a next console certificate waits that this server's update helper hasn't fetched.
 */
import { Fold } from "@/components/fold";
import { when } from "@/components/shell";
import { t, type MessageKey } from "@/lib/i18n";
import type { Host } from "./model";

const WARN_DAYS = 14;
const DAY_MS = 86_400_000;

/** The certificates of one server; nothing while its probe names none and its helper is current. */
export function HostCerts({ h }: { h: Host }) {
  if (h.certs.length === 0 && !h.clientCaBehind) return null;
  const now = Date.now();
  const left = (iso: string) => Math.floor((Date.parse(iso) - now) / DAY_MS);
  const ending = h.certs.filter((c) => left(c.notAfter) < WARN_DAYS).length;
  return (
    <Fold
      title={t("server.certs.title")}
      tone={ending > 0 || h.clientCaBehind ? "warn" : "default"}
      meta={t("server.certs.meta", { count: h.certs.length, ending })}
    >
      {h.clientCaBehind && <p className="mb-2 text-xs font-semibold text-amber-800">{t("server.certs.behind")}</p>}
      <table className="w-full text-xs">
        <tbody>
          {h.certs.map((c) => {
            const days = left(c.notAfter);
            const name = t(`server.certs.names.${c.cert}` as MessageKey);
            return (
              <tr key={c.cert} className="border-t border-slate-100">
                <td className="py-1">{name.startsWith("server.certs.") ? c.cert : name}</td>
                <td className="py-1 text-right tabular-nums">{when(c.notAfter)}</td>
                <td className={`py-1 text-right ${days < WARN_DAYS ? "font-semibold text-red-700" : "text-slate-500"}`}>
                  {t("server.certs.daysLeft", { days })}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-slate-500">{t("server.certs.how")}</p>
    </Fold>
  );
}
