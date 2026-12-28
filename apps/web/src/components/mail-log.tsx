"use client";

// The parts of Logs → Mail log (ADR 0050): the filters, the counts per day and the table of messages.
import { useState } from "react";
import { card, field, quiet, when } from "@/components/shell";
import { day } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import {
  isDomain,
  MAIL_APPS,
  MAIL_DAYS,
  MAIL_RESULTS,
  resultTone,
  type MailDay,
  type MailFilter,
  type MailLine,
} from "@/lib/mail-log";

/** A result as a small coloured badge. */
function ResultBadge({ result }: { result: string }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-xs ${resultTone(result)}`}>
      {t(`mailLog.results.${result}` as MessageKey)}
    </span>
  );
}

/** A choice of one value or all. */
function Choose(props: {
  label: string;
  all: string;
  value: string | undefined;
  values: readonly string[];
  text?: (v: string) => string;
  onChange: (v: string) => void;
}) {
  const { label, all, value, values, text = (v) => v, onChange } = props;
  return (
    <select
      className={`${field} w-full min-w-0 sm:w-auto sm:max-w-xs`}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      aria-label={label}
    >
      <option value="">{all}</option>
      {(value && !values.includes(value) ? [value, ...values] : values).map((v) => (
        <option key={v} value={v}>
          {text(v)}
        </option>
      ))}
    </select>
  );
}

/** The filters: the period and the choices at once, the domain and organisation when the button is pressed. */
export function MailFilters(props: {
  filter: MailFilter;
  kinds: readonly string[];
  onChange: (f: MailFilter) => void;
}) {
  const { filter, kinds, onChange } = props;
  const [typed, setTyped] = useState({ domain: filter.domain ?? "", tenant: filter.tenant ?? "" });
  const [wrong, setWrong] = useState(false);
  const set = (k: keyof MailFilter, v: string) =>
    onChange({ ...filter, [k]: k === "days" ? Number(v) : v || undefined, before: undefined });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={`${field} w-full min-w-0 sm:w-auto`}
          value={filter.days}
          onChange={(e) => set("days", e.target.value)}
          aria-label={t("mailLog.period")}
        >
          {MAIL_DAYS.map((d) => (
            <option key={d} value={d}>
              {d === 1 ? t("mailLog.today") : t("mailLog.days", { n: d })}
            </option>
          ))}
        </select>
        <Choose
          label={t("mailLog.app")}
          all={t("mailLog.allApps")}
          value={filter.app}
          values={MAIL_APPS}
          text={(v) => t(`mailLog.apps.${v}` as MessageKey)}
          onChange={(v) => set("app", v)}
        />
        <Choose
          label={t("mailLog.kind")}
          all={t("mailLog.allKinds")}
          value={filter.kind}
          values={kinds}
          onChange={(v) => set("kind", v)}
        />
        <Choose
          label={t("mailLog.result")}
          all={t("mailLog.allResults")}
          value={filter.result}
          values={MAIL_RESULTS}
          text={(v) => t(`mailLog.results.${v}` as MessageKey)}
          onChange={(v) => set("result", v)}
        />
      </div>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed.domain.trim() && !isDomain(typed.domain)) return setWrong(true);
          onChange({ ...filter, domain: typed.domain.trim().toLowerCase(), tenant: typed.tenant, before: undefined });
        }}
      >
        {(["domain", "tenant"] as const).map((k) => (
          <input
            key={k}
            className={`${field} w-full min-w-0 sm:w-56`}
            value={typed[k]}
            placeholder={t(`mailLog.${k}` as MessageKey)}
            aria-label={t(`mailLog.${k}` as MessageKey)}
            onChange={(e) => {
              setTyped({ ...typed, [k]: e.target.value });
              setWrong(false);
            }}
          />
        ))}
        <button type="submit" className={quiet}>
          {t("mailLog.filter")}
        </button>
        {wrong && <span className="text-sm text-amber-900">{t("mailLog.badDomain")}</span>}
      </form>
    </div>
  );
}

/** The counts per day: sent, deferred and failed, oldest first. */
export function DayCounts({ counts }: { counts: readonly MailDay[] }) {
  if (!counts.length) return null;
  return (
    <div className={`${card} overflow-x-auto`}>
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-slate-500">
          <tr>
            <th className="px-3 py-2">{t("mailLog.day")}</th>
            {MAIL_RESULTS.map((r) => (
              <th key={r} className="px-3 py-2 text-right">
                {t(`mailLog.results.${r}` as MessageKey)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {counts.map((c) => (
            <tr key={c.day} className="border-t border-slate-100">
              <td className="whitespace-nowrap px-3 py-1.5">{day(c.day, { dateStyle: "medium" })}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{c.sent}</td>
              <td className={`px-3 py-1.5 text-right tabular-nums ${c.deferred ? "text-amber-900" : ""}`}>
                {c.deferred}
              </td>
              <td className={`px-3 py-1.5 text-right tabular-nums ${c.failed ? "text-red-900" : ""}`}>{c.failed}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The messages, newest first: when, who sent it, what kind, to which domain, how and with what result. */
export function MailTable({ lines }: { lines: readonly MailLine[] }) {
  return (
    <div className={`${card} overflow-x-auto`}>
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-slate-500">
          <tr>
            <th className="px-3 py-2">{t("mailLog.at")}</th>
            <th className="px-3 py-2">{t("mailLog.kind")}</th>
            <th className="px-3 py-2">{t("mailLog.domain")}</th>
            <th className="px-3 py-2">{t("mailLog.organisation")}</th>
            <th className="px-3 py-2">{t("mailLog.result")}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className="border-t border-slate-100 align-top">
              <td className="whitespace-nowrap px-3 py-1.5 text-slate-500">
                {when(l.at)}
                <p className="text-xs text-slate-400">{t(`mailLog.apps.${l.app}` as MessageKey)}</p>
              </td>
              <td className="px-3 py-1.5 font-mono text-xs">{l.kind}</td>
              <td className="px-3 py-1.5 font-mono text-xs">{l.domain ?? "—"}</td>
              <td className="px-3 py-1.5 text-xs">
                {l.tenant ? (l.tenant.name ?? <span className="font-mono">{l.tenant.id}</span>) : "—"}
              </td>
              <td className="px-3 py-1.5">
                <ResultBadge result={l.result} />{" "}
                <span className="text-xs text-slate-500">{t(`mailLog.routes.${l.route}` as MessageKey)}</span>
                {(l.code || l.error) && (
                  <p className="max-w-md text-xs text-slate-600">
                    {l.code && <span className="font-mono">{l.code}</span>} {l.error}
                  </p>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
