"use client";

/**
 * A server's logs on its card (ADR 0052): its log shipper (when it last delivered, what it had to drop, what waits)
 * and, for administrators, "Fetch log": the server's info lines of the last minutes, of one service or all of ours,
 * fetched by an order of its update helper and redacted on the server.
 */
import { useState } from "react";
import { Fold } from "@/components/fold";
import { FetchedLines } from "@/components/log-fetch";
import { Alert, field, number, quiet, useMay, when } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { apiErrorText, t } from "@/lib/i18n";
import { FETCH_MINUTES, type FetchStarted } from "@/lib/log-fetch";
import type { Host } from "./model";

/** The logs part of one server's card. */
export function HostLogs({ h }: { h: Host }) {
  const may = useMay("serverLogs");
  const s = h.shipper;
  const tone = !s ? "default" : s.silent ? "danger" : s.dropped > 0 ? "warn" : "default";
  const meta = s
    ? t(s.silent ? "serverLogs.shipper.silent" : "serverLogs.shipper.meta", { at: when(s.shippedAt) })
    : t("serverLogs.shipper.none");
  if (!s && !may) return null;
  return (
    <Fold title={t("serverLogs.title")} tone={tone} meta={meta}>
      <p className="text-xs text-slate-600">
        {s
          ? t("serverLogs.shipper.status", {
              at: when(s.shippedAt),
              lines: number.format(s.lines),
              dropped: number.format(s.dropped),
              queued: number.format(s.queued),
            })
          : t("serverLogs.shipper.how")}
      </p>
      {may && <FetchForm h={h} />}
    </Fold>
  );
}

/** "Fetch log": a service (or all of ours) and a period; the answer below once the server sent it. */
function FetchForm({ h }: { h: Host }) {
  const [unit, setUnit] = useState("");
  const [minutes, setMinutes] = useState<number>(60);
  const [started, setStarted] = useState<FetchStarted | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const units = h.services.map((x) => x.name).filter((n) => n.endsWith(".service"));
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { address: h.address, minutes, ...(unit ? { unit } : {}) };
      setStarted((await api<{ fetch: FetchStarted }>("/server/logs", body)).fetch);
    } catch (err) {
      setError(apiErrorText(err instanceof ApiError ? err : null));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={field}
          value={unit}
          onChange={(e) => setUnit(e.target.value)}
          aria-label={t("serverLogs.unit")}
        >
          <option value="">{t("serverLogs.allUnits")}</option>
          {units.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
        <select
          className={field}
          value={minutes}
          onChange={(e) => setMinutes(Number(e.target.value))}
          aria-label={t("serverLogs.period")}
        >
          {FETCH_MINUTES.map((m) => (
            <option key={m} value={m}>
              {t("serverLogs.lastMinutes", { n: m })}
            </option>
          ))}
        </select>
        <button type="button" className={quiet} disabled={busy} onClick={() => void start()}>
          {t("serverLogs.fetch")}
        </button>
      </div>
      <p className="text-xs text-slate-500">{t("serverLogs.fetchHint")}</p>
      <Alert text={error} />
      {started && <FetchedLines id={started.id} />}
    </div>
  );
}
