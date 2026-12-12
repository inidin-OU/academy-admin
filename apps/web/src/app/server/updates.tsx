"use client";

/**
 * The server page's tab Updates (ADR 0029, step U4 of the plan "Server-Updates aus der Konsole"): every server with
 * the updates apt offers, and the orders an administrator sends its update helper. Everyone watching reads it; only
 * administrators send. While an order waits for its answer the tab reads again every ten seconds.
 */
import { useCallback, useEffect, useState } from "react";
import { Alert, useData, useMay } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { open, type Updates } from "./update-model";
import { ConfirmOrder, type Pending } from "./update-orders";
import { UpdateServerFold } from "./update-server";

/** While an order is under way, how often the tab reads again. */
const POLL_MS = 10_000;

/** The tab's body: loads its own data. */
export function ServerUpdates() {
  const load = useCallback(() => api<Updates>("/server/updates"), []);
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("serverUpdates");
  const [pending, setPending] = useState<Pending | null>(null);
  const underWay = !!data?.servers.some((s) => s.orders.some(open));
  useEffect(() => {
    if (!underWay) return;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [underWay, reload]);

  return (
    <section className="space-y-3">
      <p className="text-sm text-slate-600">{t("serverUpdates.intro")}</p>
      <Alert text={error} />
      {data?.maintenanceLocked && (
        <p className="rounded bg-amber-50 p-2 text-sm text-amber-900">{t("serverUpdates.maintenanceLocked")}</p>
      )}
      {data && data.servers.length === 0 && <p className="text-sm text-slate-500">{t("serverUpdates.none")}</p>}
      <div className="space-y-2">
        {data?.servers.map((s) => (
          <UpdateServerFold
            key={s.address}
            s={s}
            write={write}
            busy={busy}
            maintenanceLocked={data.maintenanceLocked}
            act={act}
            confirm={setPending}
          />
        ))}
      </div>
      <ConfirmOrder pending={pending} onClose={() => setPending(null)} />
    </section>
  );
}
