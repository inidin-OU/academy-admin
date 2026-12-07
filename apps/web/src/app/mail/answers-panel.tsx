"use client";

import { useState } from "react";
import { button, card, field, when } from "@/components/shell";
import { Fold } from "@/components/fold";
import { Steps } from "@/components/parts";
import { api, ApiError } from "@/lib/api";
import { t } from "@/lib/i18n";

export type AnswersMode = "off" | "imap" | "m365" | "maildir";
export interface Answers {
  mode: AnswersMode;
  address: string | null;
  example: string | null;
  authservId: string | null;
  imap: { host: string | null; port: number | null; user: string | null; passwordSet: boolean };
  maildirPath: string | null;
  state: { checkedAt: string | null; taken: number; refused: number; error: string | null };
}

const MODES: AnswersMode[] = ["off", "imap", "m365", "maildir"];

/**
 * Mail → Answers (the console's ADR 0006): how answers to tickets by email come back, saved on its
 * own. The console reads the mailbox every minute; the line below says what the last round found.
 */
export function AnswersPanel({
  answers,
  write,
  mxOk,
  onSaved,
}: {
  answers: Answers;
  write: boolean;
  mxOk: boolean | null;
  onSaved: () => void;
}) {
  const [mode, setMode] = useState<AnswersMode>(answers.mode);
  const [address, setAddress] = useState(answers.address ?? "");
  const [authservId, setAuthservId] = useState(answers.authservId ?? "");
  const [host, setHost] = useState(answers.imap.host ?? "");
  const [port, setPort] = useState(String(answers.imap.port ?? 993));
  const [user, setUser] = useState(answers.imap.user ?? "");
  const [password, setPassword] = useState("");
  const [maildirPath, setMaildirPath] = useState(answers.maildirPath ?? "/var/mail/academy/Maildir");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  function save() {
    setBusy(true);
    setMessage(null);
    void api("/mail/answers", undefined, "PUT", {
      mode,
      address: address.trim() || null,
      authservId: authservId.trim() || null,
      ...(mode === "imap"
        ? { imap: { host: host.trim(), port: Number(port), user: user.trim(), ...(password ? { password } : {}) } }
        : {}),
      ...(mode === "maildir" ? { maildirPath: maildirPath.trim() } : {}),
    })
      .then(
        () => {
          setMessage({ ok: true, text: t("mail.answers.saved") });
          setPassword("");
          onSaved();
        },
        (err: unknown) =>
          setMessage({ ok: false, text: err instanceof ApiError ? (err.detail ?? err.code) : String(err) }),
      )
      .finally(() => setBusy(false));
  }

  return (
    <div className="grid gap-3">
      <fieldset className={`${card} grid gap-2 px-4 py-4 text-sm`}>
        <legend className="sr-only">{t("mail.answers.choice")}</legend>
        {MODES.map((m) => (
          <label key={m} className="flex items-start gap-2">
            <input
              type="radio"
              name="answersMode"
              value={m}
              className="mt-1"
              checked={mode === m}
              onChange={() => setMode(m)}
              disabled={!write}
            />
            <span>
              <span className="font-medium">{t(`mail.answers.mode.${m}`)}</span>
              <span className="block text-slate-500">{t(`mail.answers.hint.${m}`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {mode !== "off" && (
        <div className={`${card} grid gap-3 px-4 py-4 text-sm sm:grid-cols-2`}>
          <label className="grid gap-1">
            {t("mail.answers.address")}
            <input
              className={field}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="support@academy.example.com"
              disabled={!write}
            />
          </label>
          <label className="grid gap-1">
            {t("mail.authservId")}
            <input
              className={field}
              value={authservId}
              onChange={(e) => setAuthservId(e.target.value)}
              placeholder="mail.academy.example.com"
              disabled={!write}
            />
          </label>
          <p className="text-slate-500 sm:col-span-2">
            {t("mail.answers.addressHint", { example: answers.example ?? "support+…@academy.example.com" })}{" "}
            {t("mail.answers.authservHint")}
          </p>
          {mode === "imap" && (
            <>
              <label className="grid gap-1">
                {t("mail.host")}
                <input
                  className={field}
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="imap.example.com"
                  disabled={!write}
                />
              </label>
              <label className="grid gap-1">
                {t("mail.port")}
                <input
                  className={field}
                  type="number"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  disabled={!write}
                />
              </label>
              <label className="grid gap-1">
                {t("mail.username")}
                <input
                  className={field}
                  value={user}
                  onChange={(e) => setUser(e.target.value)}
                  autoComplete="off"
                  disabled={!write}
                />
              </label>
              <label className="grid gap-1">
                {t("mail.password")}
                <input
                  className={field}
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={answers.imap.passwordSet ? t("mail.secretKept") : ""}
                  autoComplete="new-password"
                  disabled={!write}
                />
              </label>
            </>
          )}
          {mode === "maildir" && (
            <label className="grid gap-1 sm:col-span-2">
              {t("mail.answers.maildir")}
              <input
                className={field}
                value={maildirPath}
                onChange={(e) => setMaildirPath(e.target.value)}
                disabled={!write}
              />
            </label>
          )}
        </div>
      )}
      {mode === "maildir" && <LocalServer maildirPath={maildirPath} mxOk={mxOk} />}
      {write && (
        <div className="flex items-center gap-2">
          <button type="button" className={button} disabled={busy} onClick={save}>
            {t("mail.answers.save")}
          </button>
        </div>
      )}
      {message && (
        <p
          role="status"
          className={`rounded-lg px-3 py-2 text-sm ${message.ok ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}
        >
          {message.text}
        </p>
      )}
      <p className={`${card} px-4 py-3 text-sm`}>{roundText(answers)}</p>
    </div>
  );
}

/** What the last round found, or why there is none. */
function roundText(answers: Answers): string {
  const s = answers.state;
  if (answers.mode === "off") return t("mail.answers.off");
  if (s.error) return t("mail.answers.error", { error: s.error, at: when(s.checkedAt) });
  if (!s.checkedAt) return t("mail.answers.notYet");
  return t("mail.answers.round", { at: when(s.checkedAt), taken: String(s.taken), refused: String(s.refused) });
}

/** The mail server on this machine: the steps, with the rights on the Maildir to copy. */
function LocalServer({ maildirPath, mxOk }: { maildirPath: string; mxOk: boolean | null }) {
  return (
    <Fold card id="local-server" title={t("mail.answers.local.title")} meta={t("mail.answers.local.meta")}>
      <Steps
        items={[
          { title: t("mail.answers.local.mx"), body: t("mail.answers.local.mxBody") },
          { title: t("mail.answers.local.server"), body: t("mail.answers.local.serverBody") },
          {
            title: t("mail.answers.local.rights"),
            body: t("mail.answers.local.rightsBody"),
            copy: `sudo chgrp -R academy-admin ${maildirPath} && sudo chmod -R g+rwX ${maildirPath}`,
          },
          { title: t("mail.answers.local.milter"), body: t("mail.answers.local.milterBody") },
        ]}
      />
      {mxOk !== null && <p className="text-sm">{t(mxOk ? "mail.mxOk" : "mail.mxWrong")}</p>}
    </Fold>
  );
}
