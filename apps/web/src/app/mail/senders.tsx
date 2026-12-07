"use client";

import { when } from "@/components/shell";
import { Fold } from "@/components/fold";
import { t } from "@/lib/i18n";
import type { App, Check, Sender } from "./mail-types";

const APPS: App[] = ["console", "portal", "site"];

/**
 * Every application whose last send failed, above the tabs: its reason as it reported it and, where
 * the console knows what the settings need (a local relay without STARTTLS, say), what to change.
 */
export function FailingSenders({ senders }: { senders: Sender[] }) {
  const failing = senders.filter((s) => s.state === "failing");
  if (!failing.length) return null;
  return (
    <div
      role="alert"
      className="grid gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800"
      data-testid="mail-failing"
    >
      {failing.map((s) => (
        <p key={s.app}>
          {t("mail.failing", {
            app: t(`mail.apps.name.${s.app}`),
            at: when(s.lastErrorAt),
            reason: s.lastError ?? "—",
          })}
          {s.hint && <span className="mt-1 block font-medium">{t(`mail.hint.${s.hint}`)}</span>}
        </p>
      ))}
    </div>
  );
}

/** The result of Mail → Check, shown after a save and on the button. */
export function CheckResult({ check }: { check: Check | null }) {
  if (!check || (!check.checked && !check.reason)) return null;
  return (
    <p
      role="status"
      data-testid="mail-check"
      className={`rounded-lg px-3 py-2 text-sm ${check.ok ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}
    >
      {check.ok ? t("mail.checkOk") : t("mail.checkFailed", { reason: check.reason ?? "—" })}
      {check.hint && <span className="mt-1 block font-medium">{t(`mail.hint.${check.hint}`)}</span>}
    </p>
  );
}

/** Mail → Applications: each application's last send as it reported it. */
export function SendersPanel({ senders }: { senders: Sender[] }) {
  const byApp = new Map(senders.map((r) => [r.app, r]));
  return (
    <>
      <p className="text-sm text-slate-600">{t("mail.apps.intro")}</p>
      {APPS.map((a) => {
        const r = byApp.get(a);
        const meta =
          !r || r.state === "unknown"
            ? t("mail.apps.unknown")
            : r.state === "ok"
              ? t("mail.apps.ok", { at: when(r.lastOkAt) })
              : t("mail.apps.failing", { at: when(r.lastErrorAt) });
        return (
          <Fold
            key={a}
            card
            id={`app-${a}`}
            title={t(`mail.apps.name.${a}`)}
            meta={meta}
            tone={r?.state === "failing" ? "warn" : "default"}
            defaultOpen={r?.state === "failing"}
          >
            <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[12rem_1fr]">
              <dt className="text-slate-500">{t("mail.apps.route")}</dt>
              <dd>{r?.route ? t(`mail.route.${r.route}`) : "—"}</dd>
              <dt className="text-slate-500">{t("mail.apps.lastOk")}</dt>
              <dd>{r?.lastOkAt ? when(r.lastOkAt) : "—"}</dd>
              <dt className="text-slate-500">{t("mail.apps.lastError")}</dt>
              <dd>{r?.lastErrorAt ? when(r.lastErrorAt) : "—"}</dd>
              {r?.lastError && (
                <>
                  <dt className="text-slate-500">{t("mail.apps.reason")}</dt>
                  <dd className={r.state === "failing" ? "text-red-700" : "text-slate-600"}>
                    {r.lastError}
                    {r.hint && <span className="mt-1 block font-medium">{t(`mail.hint.${r.hint}`)}</span>}
                  </dd>
                </>
              )}
            </dl>
          </Fold>
        );
      })}
    </>
  );
}
