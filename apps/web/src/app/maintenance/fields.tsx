"use client";

/** The maintenance page's small pieces: an id to copy, the note fields, a window's form fields and the quiet state. */
import { useState } from "react";
import { field, heading, quiet } from "@/components/shell";
import { t, type MessageKey } from "@/lib/i18n";
import { ZonedInput } from "@/components/zone-hint";
import { LANGUAGE_NAMES, LANGUAGES, local, type Status, type Window } from "./model";

/**
 * An id that `academy-maintenance backup|restore` asks for (the console's deploy/maintenance.sh, ADR 0005): shown
 * whole and copied with one click, since a backup or restore needs it exactly.
 */
export function CopyId({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard?.writeText(value).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      },
      () => {},
    );
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-slate-500">{label}</span>
      <code className="select-all break-all rounded bg-slate-100 px-2 py-0.5 text-xs">{value}</code>
      <button type="button" className={quiet} onClick={copy}>
        {copied ? t("maintenance.copied") : t("maintenance.copy")}
      </button>
    </div>
  );
}

/** The public note's fields, one per language, filled from a window's note when there is one. */
export function Notes({ note = {} }: { note?: Record<string, string> }) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-slate-600">{t("maintenance.note")}</legend>
      {LANGUAGES.map((l) => (
        <label key={l} className="grid gap-1 sm:grid-cols-[8rem_1fr] sm:items-center">
          <span className="text-slate-500">{t("maintenance.noteLanguage", { language: LANGUAGE_NAMES[l] })}</span>
          <input className={field} name={`note-${l}`} maxLength={300} defaultValue={note[l] ?? ""} />
        </label>
      ))}
    </fieldset>
  );
}

/** A window's start, end, reason and notes: the fields of planning and of changing one. */
export function WindowFields({ w }: { w?: Window }) {
  const start = w?.startsAt ?? new Date(Date.now() + 3 * 24 * 3600_000).toISOString();
  const end = w?.plannedEndAt ?? new Date(Date.parse(start) + 90 * 60_000).toISOString();
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">
          {t("maintenance.startsAt")}
          <ZonedInput name="startsAt" required defaultValue={local(start)} />
        </label>
        <label className="grid gap-1">
          {t("maintenance.plannedEndAt")}
          <ZonedInput name="plannedEndAt" required defaultValue={local(end)} />
        </label>
      </div>
      <label className="grid gap-1">
        {t("maintenance.reason")}
        <textarea
          className={field}
          name="reason"
          required
          minLength={3}
          maxLength={2000}
          rows={2}
          defaultValue={w?.reason ?? ""}
        />
      </label>
      <Notes note={w?.publicNote} />
      {w?.announcedAt && <p className="text-slate-500">{t("maintenance.changeHint")}</p>}
    </>
  );
}

/** What still runs while the portal is locked, and whether it is quiet enough for the backup. */
export function QuietStatus({ status }: { status: Status }) {
  const rows = ["factorySteps", "labSessions", "liveSessions", "jobs"] as const;
  return (
    <div>
      <h3 className={heading}>{t("maintenance.status")}</h3>
      <p className={status.quiet ? "text-emerald-800" : "text-amber-800"}>
        {t(status.quiet ? "maintenance.statusQuiet" : "maintenance.statusBusy")}
      </p>
      <ul className="mt-2 grid gap-1 sm:grid-cols-2">
        {rows.map((r) => (
          <li key={r} className="flex items-baseline gap-2">
            <span className="w-8 shrink-0 text-right font-medium tabular-nums">{status[r]}</span>
            <span>{t(`maintenance.statusRows.${r}` as MessageKey)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
