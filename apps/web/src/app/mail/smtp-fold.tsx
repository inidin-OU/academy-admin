// The Mail page's SMTP fold: server, port, TLS mode (none only on this machine), login and the sender.
"use client";

import type { ReactNode } from "react";
import { field } from "@/components/shell";
import { Fold } from "@/components/fold";
import { t } from "@/lib/i18n";
import { loopbackHost, withHost, type Draft, type Mail, type Tls } from "./mail-types";

const TLS: Tls[] = ["implicit", "starttls", "none"];

/**
 * Sending → An SMTP server: host, port, TLS, sign-in. A server on this machine gets "No TLS" when
 * its host is typed (a local relay such as Postfix takes mail without it); TLS stays required
 * anywhere else, in the private network too (ADR 0030).
 */
export function SmtpFold({
  d,
  setDraft,
  data,
  write,
  input,
}: {
  d: Draft;
  setDraft: (d: Draft) => void;
  data: Mail;
  write: boolean;
  input: (k: keyof Draft, label: string, extra?: Record<string, unknown>) => ReactNode;
}) {
  const plainPublic = d.smtpTls === "none" && !!d.smtpHost && !loopbackHost(d.smtpHost);
  const saved = data.settings?.smtp;
  return (
    <Fold
      card
      id="smtp"
      title={t("mail.routeName.smtp")}
      defaultOpen={d.route === "smtp"}
      meta={
        saved?.host
          ? `${saved.host}:${saved.port ?? "?"} · ${t(`mail.tls.${saved.tls ?? "starttls"}`)}`
          : t("mail.notSet")
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">
          {t("mail.host")}
          <input
            className={field}
            name="smtpHost"
            value={d.smtpHost}
            onChange={(e) => setDraft(withHost(d, e.target.value))}
            disabled={!write}
            placeholder="smtp.example.com"
            autoComplete="off"
          />
        </label>
        {input("smtpPort", t("mail.port"), { type: "number", min: 1, max: 65535 })}
        <label className="grid gap-1">
          {t("mail.tlsMode")}
          <select
            className={field}
            name="smtpTls"
            value={d.smtpTls}
            onChange={(e) => setDraft({ ...d, smtpTls: e.target.value as Tls })}
            disabled={!write}
          >
            {TLS.map((m) => (
              <option key={m} value={m}>
                {t(`mail.tls.${m}`)}
              </option>
            ))}
          </select>
        </label>
        {input("smtpUser", t("mail.username"), { autoComplete: "off" })}
        {input("smtpPassword", t("mail.password"), {
          type: "password",
          placeholder: saved?.passwordSet ? t("mail.secretKept") : "",
          autoComplete: "new-password",
        })}
      </div>
      {d.smtpTls === "none" &&
        (plainPublic ? (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-red-800">{t("mail.tlsRequired")}</p>
        ) : loopbackHost(d.smtpHost) ? (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-slate-700">{t("mail.tlsLocal")}</p>
        ) : (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">{t("mail.tlsNoneWarning")}</p>
        ))}
      <p className="text-slate-500">{t("mail.smtpHint")}</p>
    </Fold>
  );
}
