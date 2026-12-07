"use client";

/** Small pieces the moderation dialogs share: the line after a step, and a statement of reasons as sent. */
import { when } from "@/components/shell";
import { t, type MessageKey } from "@/lib/i18n";
import { mailState, type Statement } from "@/lib/moderation";

/** A line saying how a step went (the moderation dialogs in components/moderation/). */
export type Note = { ok: boolean; text: string } | null;

/** The step's line, green when it went through and red when it failed; nothing without a note. */
export function NoteLine({ note }: { note: Note }) {
  return note ? (
    <p
      role={note.ok ? "status" : "alert"}
      className={`rounded-lg px-3 py-2 text-xs ${note.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-800"}`}
    >
      {note.text}
    </p>
  ) : null;
}

/** A statement of reasons as the person read it, with where its mail stands. */
export function StatementCard({ s }: { s: Statement }) {
  const state = mailState(s);
  return (
    <div className="space-y-0.5 rounded-lg border border-slate-200 px-3 py-2 text-xs">
      <p className="font-semibold">
        #{s.ref} · {t(`moderation.actions.${s.action}` as MessageKey)}
        {s.itemLabel ? ` · ${s.itemLabel}` : ""}
      </p>
      <p>{s.facts}</p>
      <p className="text-slate-600">
        {[
          `${t(`moderation.grounds.${s.ground}` as MessageKey)}${s.rule ? `: ${s.rule}` : ""}`,
          s.automatedDetection || s.automatedDecision ? t("moderation.automatedShort") : t("moderation.byPerson"),
          s.until ? t("moderation.until", { at: when(s.until) }) : null,
          s.decidedBy === "platform"
            ? t("moderation.handler.platform")
            : (s.organisation?.name ?? t("moderation.handler.organisation")),
          when(s.createdAt),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <p
        className={
          state === "sent" ? "text-emerald-800" : state === "undeliverable" ? "text-amber-800" : "text-slate-500"
        }
      >
        {t(`moderation.mail.${state}` as MessageKey, { at: when(s.sentAt) })}
      </p>
    </div>
  );
}
