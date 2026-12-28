"use client";

// The parts of Logs → Errors and events (ADR 0049): the list's filters, the table of kinds and the table of samples.
import Link from "next/link";
import { useState } from "react";
import { card, field, quiet, when } from "@/components/shell";
import { t, type MessageKey } from "@/lib/i18n";
import {
  EVENT_DAYS,
  EVENT_LEVELS,
  EVENT_STATES,
  jobHref,
  levelTone,
  type EventFilter,
  type FactoryTargets,
  type EventKind,
  type EventSample,
} from "@/lib/ops-events";

/** A level as a small coloured badge. */
export function LevelBadge({ level }: { level: string }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-xs ${levelTone(level)}`}>
      {t(`opsEvents.levels.${level}` as MessageKey)}
    </span>
  );
}

/** A choice of one value or all, as the filter bar shows it. */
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

/** The list's filters: the period and the choices at once, the ids when the button is pressed. */
export function EventFilters(props: {
  filter: EventFilter;
  components: readonly string[];
  hosts: readonly string[];
  onChange: (f: EventFilter) => void;
}) {
  const { filter, components, hosts, onChange } = props;
  const [ids, setIds] = useState({
    tenant: filter.tenant ?? "",
    job: filter.job ?? "",
    requestId: filter.requestId ?? "",
  });
  const set = (k: keyof EventFilter, v: string) =>
    onChange({ ...filter, [k]: k === "days" ? Number(v) : v || undefined, before: undefined });
  const idField = (k: keyof typeof ids, label: string) => (
    <input
      className={`${field} w-full min-w-0 sm:w-56`}
      value={ids[k]}
      placeholder={label}
      aria-label={label}
      onChange={(e) => setIds({ ...ids, [k]: e.target.value })}
    />
  );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={`${field} w-full min-w-0 sm:w-auto`}
          value={filter.days}
          onChange={(e) => set("days", e.target.value)}
          aria-label={t("opsEvents.period")}
        >
          {EVENT_DAYS.map((d) => (
            <option key={d} value={d}>
              {d === 1 ? t("opsEvents.today") : t("opsEvents.days", { n: d })}
            </option>
          ))}
        </select>
        <Choose
          label={t("opsEvents.component")}
          all={t("opsEvents.allComponents")}
          value={filter.component}
          values={components}
          onChange={(v) => set("component", v)}
        />
        <Choose
          label={t("opsEvents.host")}
          all={t("opsEvents.allHosts")}
          value={filter.host}
          values={hosts}
          onChange={(v) => set("host", v)}
        />
        <Choose
          label={t("opsEvents.level")}
          all={t("opsEvents.allLevels")}
          value={filter.level}
          values={EVENT_LEVELS}
          text={(v) => t(`opsEvents.levels.${v}` as MessageKey)}
          onChange={(v) => set("level", v)}
        />
        <Choose
          label={t("opsEvents.state")}
          all={t("opsEvents.allStates")}
          value={filter.state}
          values={EVENT_STATES}
          text={(v) => t(`opsEvents.states.${v}` as MessageKey)}
          onChange={(v) => set("state", v)}
        />
      </div>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          onChange({ ...filter, ...ids, before: undefined });
        }}
      >
        {idField("tenant", t("opsEvents.tenant"))}
        {idField("job", t("opsEvents.job"))}
        {idField("requestId", t("opsEvents.requestId"))}
        <button type="submit" className={quiet}>
          {t("opsEvents.filter")}
        </button>
      </form>
    </div>
  );
}

/** The kinds, newest first: each opens its own page. */
export function KindTable({ kinds }: { kinds: readonly EventKind[] }) {
  return (
    <div className={`${card} overflow-x-auto`}>
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-slate-500">
          <tr>
            <th className="px-3 py-2">{t("opsEvents.lastSeen")}</th>
            <th className="px-3 py-2">{t("opsEvents.kind")}</th>
            <th className="px-3 py-2">{t("opsEvents.component")}</th>
            <th className="px-3 py-2">{t("opsEvents.state")}</th>
            <th className="px-3 py-2 text-right">{t("opsEvents.times")}</th>
          </tr>
        </thead>
        <tbody>
          {kinds.map((k) => (
            <tr key={k.fingerprint} className="border-t border-slate-100 align-top">
              <td className="whitespace-nowrap px-3 py-1.5 text-slate-500">
                {when(k.lastSeen)}
                <p className="text-xs text-slate-400">
                  {t("opsEvents.firstSeen")}: {when(k.firstSeen)}
                </p>
              </td>
              <td className="px-3 py-1.5">
                <Link href={`/logs/events/${k.fingerprint}`} className="text-sky-800 hover:underline">
                  {k.msg || k.code || k.fingerprint.slice(0, 12)}
                </Link>
                <p className="text-xs text-slate-500">
                  <LevelBadge level={k.level} /> {k.code && <span className="font-mono">{k.code}</span>}{" "}
                  {k.frame && <span className="font-mono text-slate-400">{k.frame}</span>}
                </p>
              </td>
              <td className="px-3 py-1.5">
                <span className="font-mono text-xs">{k.component}</span>
                {k.host && <p className="text-xs text-slate-400">{k.host}</p>}
                <p className="text-xs text-slate-400">{t("opsEvents.organisations", { n: k.tenants })}</p>
              </td>
              <td className="px-3 py-1.5">{t(`opsEvents.states.${k.state}` as MessageKey)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{k.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A sample's job: a link to where the console shows it (ADR 0053), else its kind and id. */
function JobCell({ job, jobs }: { job: EventSample["job"]; jobs: FactoryTargets | undefined }) {
  if (!job) return <>—</>;
  const href = jobHref(job, jobs);
  const text = `${job.kind} ${job.id}`;
  return href ? (
    <Link href={href} className="text-sky-800 hover:underline">
      {text}
    </Link>
  ) : (
    <>{text}</>
  );
}

/**
 * Occurrences with their time, server, request, job and organisation; a request opens all its occurrences, a job
 * where it is shown (its course, its organisation or its platform job's page).
 */
export function SampleTable({
  samples,
  jobs,
}: {
  samples: readonly (EventSample & { component?: string })[];
  jobs?: FactoryTargets;
}) {
  return (
    <div className={`${card} overflow-x-auto`}>
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-slate-500">
          <tr>
            <th className="px-3 py-2">{t("opsEvents.detail.at")}</th>
            <th className="px-3 py-2">{t("opsEvents.host")}</th>
            <th className="px-3 py-2">{t("opsEvents.detail.request")}</th>
            <th className="px-3 py-2">{t("opsEvents.detail.jobCol")}</th>
            <th className="px-3 py-2">{t("opsEvents.detail.organisation")}</th>
          </tr>
        </thead>
        <tbody>
          {samples.map((s, n) => (
            <tr key={n} className="border-t border-slate-100 align-top">
              <td className="whitespace-nowrap px-3 py-1.5 text-slate-500">
                {when(s.at)} <LevelBadge level={s.level} />
                {s.component && <p className="font-mono text-xs">{s.component}</p>}
                {s.msg && <p className="max-w-md text-xs text-slate-600">{s.msg}</p>}
              </td>
              <td className="px-3 py-1.5 text-xs">{s.host ?? "—"}</td>
              <td className="px-3 py-1.5 font-mono text-xs">
                {s.requestId ? (
                  <Link href={`/logs/events/request/${s.requestId}`} className="text-sky-800 hover:underline">
                    {s.requestId}
                  </Link>
                ) : (
                  "—"
                )}
              </td>
              <td className="px-3 py-1.5 font-mono text-xs">
                <JobCell job={s.job} jobs={jobs} />
              </td>
              <td className="px-3 py-1.5 font-mono text-xs">{s.tenant ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
