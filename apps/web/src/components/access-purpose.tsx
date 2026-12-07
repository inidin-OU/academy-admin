/** Collects the staff access purpose and validates its supporting note or ticket for protected console actions. */
"use client";

import { useId, useState } from "react";
import { button, card, field, heading } from "@/components/shell/styles";
import { More } from "@/components/parts";
import { t, type MessageKey } from "@/lib/i18n";

/**
 * Why someone of the team opens a person's data (the API's privacy.ts, the portal's ADR 0305): a
 * purpose from the list and a ticket of the platform's queue or a few words. Every search, view and
 * action on a person sends it; the console's log keeps it. The page keeps it while it is open.
 */
export const ACCESS_PURPOSES = [
  "support_request",
  "sign_in_help",
  "data_request",
  "security",
  "legal_duty",
  "fault",
  "audit",
  "other",
] as const;
export interface AccessPurpose {
  accessPurpose: (typeof ACCESS_PURPOSES)[number] | "";
  accessNote: string;
  ticket: string;
}
export const noPurpose: AccessPurpose = { accessPurpose: "", accessNote: "", ticket: "" };

const ticketNumber = (p: AccessPurpose) => (/^\d{1,10}$/.test(p.ticket.trim()) ? Number(p.ticket.trim()) : null);

/** As the API checks it: a purpose; a ticket number or five characters; ten for "other". */
export function purposeReady(p: AccessPurpose): boolean {
  const note = p.accessNote.trim();
  if (!p.accessPurpose) return false;
  if (p.ticket.trim() && ticketNumber(p) === null) return false;
  if (p.accessPurpose === "other" && note.length < 10) return false;
  return ticketNumber(p) !== null || note.length >= 5;
}

/** Support on a platform account: the ticket that account reported is the purpose (the API's ticketFor, ADR 0022). */
export const ticketReady = (p: AccessPurpose): boolean => ticketNumber(p) !== null;

/** The fields for a request's body. */
export function purposeBody(p: AccessPurpose): Record<string, unknown> {
  const ticket = ticketNumber(p);
  return { accessPurpose: p.accessPurpose, accessNote: p.accessNote.trim(), ...(ticket ? { ticket } : {}) };
}

/**
 * The fields as request headers, for reading (the API's privacy.ts): never in the address, which the
 * server's access log keeps. URI-encoded, as headers are ASCII.
 */
export function purposeHeaders(p: AccessPurpose, search?: string): Record<string, string> {
  const ticket = ticketNumber(p);
  return {
    "x-academy-access-purpose": p.accessPurpose,
    "x-academy-access-note": encodeURIComponent(p.accessNote.trim()),
    ...(ticket ? { "x-academy-access-ticket": String(ticket) } : {}),
    ...(search ? { "x-academy-search": encodeURIComponent(search) } : {}),
  };
}

/**
 * The form at the top of a page about people: what the purpose is, for everything done here.
 * Once a purpose is set it folds to one line with "Change", so the page starts with its people.
 * `bare` drops the card, for inside a dialog.
 */
export function PurposeBar({
  value,
  onChange,
  bare = false,
}: {
  value: AccessPurpose;
  onChange: (p: AccessPurpose) => void;
  bare?: boolean;
}) {
  const ready = purposeReady(value);
  const [editing, setEditing] = useState(!ready);
  const id = useId();
  const box = bare ? "space-y-2 text-sm" : `${card} space-y-2 px-4 py-3 text-sm`;
  if (ready && !editing) {
    const ticket = ticketNumber(value);
    return (
      <section
        className={`${bare ? "" : `${card} px-4 py-2`} flex flex-wrap items-center gap-x-2 gap-y-1 text-sm`}
        aria-labelledby={id}
      >
        <h2 id={id} className="font-semibold text-slate-900">
          {t("access.title")}:
        </h2>
        <span className="text-slate-700">{t(`access.purposes.${value.accessPurpose}` as MessageKey)}</span>
        {ticket !== null && <span className="text-slate-500">· {t("access.ticketLine", { ticket })}</span>}
        {value.accessNote.trim() && (
          <span className="min-w-0 truncate text-slate-500">· {value.accessNote.trim()}</span>
        )}
        <button
          type="button"
          className="ml-auto text-sm font-medium text-teal-700 hover:underline"
          onClick={() => setEditing(true)}
        >
          {t("access.change")}
        </button>
      </section>
    );
  }
  return (
    <section className={box} aria-labelledby={id}>
      <h2 id={id} className={heading}>
        {t("access.title")}
      </h2>
      <More text={t("access.hint")} className="text-slate-600" />
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1">
          {t("access.purpose")}
          <select
            className={field}
            value={value.accessPurpose}
            onChange={(e) => onChange({ ...value, accessPurpose: e.target.value as AccessPurpose["accessPurpose"] })}
          >
            <option value="">{t("access.choose")}</option>
            {ACCESS_PURPOSES.map((p) => (
              <option key={p} value={p}>
                {t(`access.purposes.${p}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          {t("access.ticket")}
          <input
            className={`${field} w-32`}
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={10}
            value={value.ticket}
            onChange={(e) => onChange({ ...value, ticket: e.target.value })}
            placeholder="1234"
          />
        </label>
        <label className="grid min-w-64 flex-1 gap-1">
          {t("access.note")}
          <input
            className={field}
            maxLength={500}
            value={value.accessNote}
            onChange={(e) => onChange({ ...value, accessNote: e.target.value })}
            placeholder={t("access.notePlaceholder")}
          />
        </label>
        {ready && (
          <button type="button" className={button} onClick={() => setEditing(false)}>
            {t("ui.done")}
          </button>
        )}
      </div>
      <p className={`text-xs ${ready ? "text-emerald-800" : "text-slate-500"}`} role="status">
        {ready ? t("access.ready") : t("access.notReady")}
      </p>
    </section>
  );
}
