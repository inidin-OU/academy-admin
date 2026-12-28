"use client";

// Logs → Mail log: every message the platform tried to send, filtered, with the counts per day.
import { useCallback, useState } from "react";
import { Alert, quiet, Shell, Title, useData } from "@/components/shell";
import { DayCounts, MailFilters, MailTable } from "@/components/mail-log";
import { api, ApiError } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";
import { mailQuery, type MailDays, type MailFilter, type MailLine, type MailPage } from "@/lib/mail-log";

/**
 * Logs → Mail log (the API's mail-log-routes.ts, ADR 0050): the portal's, the console's and the site's messages of the
 * last 30 days, the recipient's domain only. Admins and auditors read it; reading it is logged.
 */
export default function MailLogPage() {
  const [filter, setFilter] = useState<MailFilter>({ days: 7 });
  return (
    <Shell>
      <Title title={t("mailLog.title")} intro={t("mailLog.intro")} />
      <MailLog filter={filter} onFilter={setFilter} />
      <p className="text-sm text-slate-500">{t("mailLog.readNote")}</p>
    </Shell>
  );
}

/** The filters, the counts per day and the lines with their next pages. */
function MailLog({ filter, onFilter }: { filter: MailFilter; onFilter: (f: MailFilter) => void }) {
  const first = useCallback(() => api<MailPage>(`/logs/mail${mailQuery(filter)}`), [filter]);
  const perDay = useCallback(() => api<MailDays>(`/logs/mail/days${mailQuery(filter)}`), [filter]);
  const { data: page, error } = useData(first);
  const { data: days, error: daysError } = useData(perDay);
  const [older, setOlder] = useState<{ lines: MailLine[]; next: string | null } | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lines = [...(page?.lines ?? []), ...(older?.lines ?? [])];
  const next = older ? older.next : (page?.next ?? null);
  async function loadOlder(before: string) {
    setBusy(true);
    setMoreError(null);
    try {
      const r = await api<MailPage>(`/logs/mail${mailQuery({ ...filter, before })}`);
      setOlder((o) => ({ lines: [...(o?.lines ?? []), ...r.lines], next: r.next }));
    } catch (err) {
      setMoreError(errorText(err instanceof ApiError ? err.code : "error"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-3">
      <MailFilters
        filter={filter}
        kinds={page?.kinds ?? []}
        onChange={(f) => {
          setOlder(null);
          onFilter(f);
        }}
      />
      <Alert text={error ?? daysError ?? moreError} />
      {days && <DayCounts counts={days.counts} />}
      {page &&
        (lines.length === 0 ? (
          <p className="text-sm text-slate-500">{t("mailLog.none")}</p>
        ) : (
          <MailTable lines={lines} />
        ))}
      {next && (
        <button type="button" className={quiet} disabled={busy} onClick={() => void loadOlder(next)}>
          {t("mailLog.more")}
        </button>
      )}
    </section>
  );
}
