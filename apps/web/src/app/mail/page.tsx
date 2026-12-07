"use client";

/** Platform mail settings, connection checks and sender status. */

import { type JSX, useEffect, useState } from "react";
import { Alert, card, field, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { Fold } from "@/components/fold";
import { SaveBar } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api, ApiError } from "@/lib/api";
import { t } from "@/lib/i18n";
import { AnswersPanel } from "./answers-panel";
import type { Check, Draft, Mail, Route } from "./mail-types";
import { CheckResult, FailingSenders, SendersPanel } from "./senders";
import { SmtpFold } from "./smtp-fold";

const load = () => api<Mail>("/mail");
const TABS = ["sending", "applications", "answers"] as const;
const ROUTES: Route[] = ["smtp", "m365"];

function smtpDraft(m: Mail) {
  return {
    smtpHost: m.settings?.smtp.host ?? "",
    smtpPort: String(m.settings?.smtp.port ?? 587),
    smtpTls: m.settings?.smtp.tls ?? "starttls",
    smtpUser: m.settings?.smtp.user ?? "",
    smtpPassword: "",
  } satisfies Partial<Draft>;
}

const draftOf = (m: Mail): Draft => ({
  route: m.settings?.route ?? "smtp",
  fromAddress: m.settings?.fromAddress ?? "",
  fromName: m.settings?.fromName ?? "",
  ...smtpDraft(m),
  tenantId: m.settings?.m365.tenantId ?? "",
  clientId: m.settings?.m365.clientId ?? "",
  sender: m.settings?.m365.sender ?? "",
  clientSecret: "",
});

/**
 * The platform's mail (the console's ADR 0002 and 0003): one SMTP server or Microsoft 365 and the
 * sender, which the portal, the site and the console each use themselves; how each of them last sent;
 * and how answers to tickets come back.
 */
export default function MailPage() {
  return (
    <Shell>
      <MailBody />
    </Shell>
  );
}

function MailBody() {
  const { data, error, busy, act } = useData(load);
  const write = useMay("mail");
  const [tab, setTab] = useTab(TABS);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [check, setCheck] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    if (data) setDraft(draftOf(data));
  }, [data]);

  if (!data || !draft)
    return (
      <>
        <Title title={t("mail.title")} />
        <Alert text={error} />
      </>
    );
  const d = draft;
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft({ ...d, [k]: v });
  const saved = draftOf(data);
  const changed = JSON.stringify(saved) !== JSON.stringify(d);

  function save() {
    const smtp = d.smtpHost
      ? {
          host: d.smtpHost.trim(),
          port: Number(d.smtpPort),
          tls: d.smtpTls,
          user: d.smtpUser.trim(),
          ...(d.smtpPassword ? { password: d.smtpPassword } : {}),
        }
      : undefined;
    const m365 =
      d.tenantId && d.clientId && d.sender
        ? {
            tenantId: d.tenantId,
            clientId: d.clientId,
            sender: d.sender,
            ...(d.clientSecret ? { clientSecret: d.clientSecret } : {}),
          }
        : undefined;
    setCheck(null);
    void act(() =>
      api("/mail", undefined, "PUT", {
        route: d.route,
        fromAddress: d.fromAddress,
        fromName: d.fromName,
        ...(smtp ? { smtp } : {}),
        ...(m365 ? { m365 } : {}),
      }),
    ).then((done) => {
      // Right after saving: does the server take a connection the way the applications will?
      if (done !== undefined && d.route === "smtp") checkNow();
    });
  }
  function checkNow() {
    setCheck(null);
    setChecking(true);
    void api<Check>("/mail/check", {})
      .then(setCheck, (err: unknown) =>
        setCheck({
          ok: false,
          checked: false,
          reason: err instanceof ApiError ? (err.detail ?? err.code) : String(err),
          hint: null,
        }),
      )
      .finally(() => setChecking(false));
  }
  function sendTest() {
    setTest(null);
    setTesting(true);
    void api<{ ok: boolean; route: Route }>("/mail/test", {})
      .then(
        (x) => {
          setTest({ ok: true, text: t("mail.testSent", { route: t(`mail.route.${x.route}`) }) });
        },
        (err: unknown) => {
          setTest({
            ok: false,
            text: t("mail.testFailed", { reason: err instanceof ApiError ? (err.detail ?? err.code) : String(err) }),
          });
        },
      )
      .finally(() => {
        setTesting(false);
        void act(load);
      });
  }

  const input = (k: keyof Draft, label: string, extra: Record<string, unknown> = {}) => (
    <label className="grid gap-1">
      {label}
      <input
        className={field}
        name={k}
        value={String(d[k])}
        onChange={(e) => set(k, e.target.value as never)}
        disabled={!write}
        {...extra}
      />
    </label>
  );

  return (
    <>
      <Title title={t("mail.title")} intro={t("mail.intro")} />
      <Alert text={error} />
      {effectiveRoute(data)}
      {!data.canSeal && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{t("mail.noKey")}</p>}
      {data.resealPending && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{t("mail.resealPending")}</p>
      )}
      <FailingSenders senders={data.senders} />
      <Tabs tabs={TABS} value={tab} onPick={setTab} label={(k) => t(`mail.tabs.${k}`)} />

      {tab === "sending" && (
        <Panel id="sending">
          <fieldset className={`${card} grid gap-2 px-4 py-4 text-sm`}>
            <legend className="sr-only">{t("mail.routeChoice")}</legend>
            {ROUTES.map((r) => (
              <label key={r} className="flex items-start gap-2">
                <input
                  type="radio"
                  name="route"
                  value={r}
                  className="mt-1"
                  checked={d.route === r}
                  onChange={() => set("route", r)}
                  disabled={!write}
                />
                <span>
                  <span className="font-medium">{t(`mail.routeName.${r}`)}</span>
                  <span className="block text-slate-500">{t(`mail.routeHint.${r}`)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className={`${card} grid gap-3 px-4 py-4 text-sm sm:grid-cols-2`}>
            {input("fromAddress", t("mail.fromAddress"), { type: "email", required: true })}
            {input("fromName", t("mail.fromName"), { required: true })}
          </div>
          <SmtpFold d={d} setDraft={setDraft} data={data} write={write} input={input} />
          {microsoftMailSettings(d, data, input)}
          {write && mailTestActions({ busy, testing, changed, data, sendTest, d, checking, checkNow })}
          <CheckResult check={check} />
          {test && (
            <p
              role="status"
              className={`rounded-lg px-3 py-2 text-sm ${test.ok ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}
            >
              {test.text}
            </p>
          )}
        </Panel>
      )}

      {tab === "applications" && (
        <Panel id="applications">
          <SendersPanel senders={data.senders} />
        </Panel>
      )}

      {tab === "answers" && (
        <Panel id="answers">
          <AnswersPanel answers={data.answers} write={write} mxOk={data.mxOk} onSaved={() => void act(load)} />
        </Panel>
      )}

      <SaveBar
        changed={changed}
        busy={busy}
        onSave={save}
        onDiscard={() => setDraft(saved)}
        canWrite={write}
        note={data.settings ? t("mail.savedAt", { at: when(data.settings.updatedAt) }) : t("mail.nothingSaved")}
      />
    </>
  );
}

function mailTestActions({
  busy,
  testing,
  changed,
  data,
  sendTest,
  d,
  checking,
  checkNow,
}: {
  busy: boolean;
  testing: boolean;
  changed: boolean;
  data: Mail;
  sendTest: () => void;
  d: Draft;
  checking: boolean;
  checkNow: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        className={quiet}
        disabled={busy || testing || changed || !data.settings}
        onClick={sendTest}
      >
        {t("mail.test")}
      </button>
      {d.route === "smtp" && (
        <button
          type="button"
          className={quiet}
          disabled={busy || checking || changed || data.settings?.route !== "smtp"}
          onClick={checkNow}
        >
          {t("mail.check")}
        </button>
      )}
      {(testing || checking) && (
        <span className="text-sm text-slate-500">{t(testing ? "mail.testing" : "mail.checking")}</span>
      )}
    </div>
  );
}

function microsoftMailSettings(
  d: Draft,
  data: Mail,
  input: (k: keyof Draft, label: string, extra?: Record<string, unknown>) => JSX.Element,
) {
  return (
    <Fold
      card
      id="m365"
      title={t("mail.routeName.m365")}
      defaultOpen={d.route === "m365"}
      meta={
        data.settings?.m365.sender
          ? `${data.settings.m365.sender} · ${data.settings.m365.secretSet ? t("mail.secretSet") : t("mail.secretMissing")}`
          : t("mail.notSet")
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {input("tenantId", t("mail.m365.tenantId"))}
        {input("clientId", t("mail.m365.clientId"))}
        {input("sender", t("mail.m365.sender"), { type: "email" })}
        {input("clientSecret", t("mail.m365.clientSecret"), {
          type: "password",
          placeholder: data.settings?.m365.secretSet ? t("mail.secretKept") : "",
          autoComplete: "new-password",
        })}
      </div>
      <p className="text-slate-500">{t("mail.m365.hint")}</p>
    </Fold>
  );
}

function effectiveRoute(data: Mail) {
  return (
    <p className={`${card} px-4 py-3 text-sm`} data-testid="mail-effective">
      {!data.settings ? (
        t("mail.effective.nothing")
      ) : data.notReady ? (
        <span className="text-amber-800">{t("mail.effective.notReady", { reason: data.notReady })}</span>
      ) : (
        t("mail.effective.route", { route: t(`mail.route.${data.settings.route}`) })
      )}
    </p>
  );
}
