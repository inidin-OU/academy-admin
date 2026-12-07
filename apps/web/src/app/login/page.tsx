"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import { api, type Next } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";
import { passkeyErrorCode, passkeysSupported, withPasskey } from "@/lib/passkeys";
import { BrandText } from "@/components/brand";
import { CopyLine } from "@/components/copy-line";

type Method = "totp" | "passkey";
type Step =
  | { at: "login" }
  | { at: "password"; ticket: string }
  | { at: "enroll"; ticket: string; secret: string; uri: string }
  | { at: "totp"; ticket: string; methods: Method[] };
const MIN_PASSWORD = 12;

// The portal's sign-in look (its components/ui.tsx and auth card): navy buttons, turquoise focus.
const field =
  "mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm placeholder:text-slate-400 focus:border-teal-500 focus:ring-2 focus:ring-teal-100 focus:outline-none";
const button =
  "w-full rounded-lg bg-linear-to-br from-brand-600 to-brand-500 px-4 py-2 text-sm font-semibold text-white shadow-sm shadow-brand-600/25 transition hover:from-brand-700 hover:to-brand-600 disabled:cursor-not-allowed disabled:opacity-50";
const secondary =
  "w-full rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-brand-600 transition hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";

/**
 * Password, then (once) a new one and the authenticator, then the code or a passkey: the console's
 * sign-in. A passkey also signs in alone, in place of both steps.
 */
export default function LoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<Step>({ at: "login" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  // Known only in the browser: the first render (on the server, too) shows no passkey buttons.
  const [passkeys, setPasskeys] = useState(false);
  useEffect(() => setPasskeys(passkeysSupported()), []);

  useEffect(() => {
    if (step.at !== "enroll") return setQr(null);
    void QRCode.toDataURL(step.uri, { margin: 1, width: 192 }).then(setQr, () => setQr(null));
  }, [step]);

  async function run(fn: () => Promise<Next>) {
    setBusy(true);
    setError(null);
    try {
      const n = await fn();
      if (n.next === "done") router.replace("/");
      else if (n.next === "enroll") setStep({ at: "enroll", ticket: n.ticket, secret: n.secret, uri: n.uri });
      else if (n.next === "totp") setStep({ at: "totp", ticket: n.ticket, methods: n.methods });
      else setStep({ at: n.next, ticket: n.ticket });
    } catch (err) {
      const code = passkeyErrorCode(err);
      setError(errorText(code));
      if (code === "ticket_expired") setStep({ at: "login" });
    } finally {
      setBusy(false);
    }
  }
  const value = (e: FormEvent<HTMLFormElement>, name: string) => String(new FormData(e.currentTarget).get(name) ?? "");

  return (
    <main className="app-canvas flex min-h-dvh flex-col items-center justify-center gap-6 px-4 py-10">
      <div className="flex flex-col items-center gap-3">
        <BrandText size={48} />
        <p className="rounded-full bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 ring-1 ring-rose-200">
          {t("shell.platformAdmin")}
        </p>
      </div>
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-md">
        {step.at === "login" && (
          <>
            <Form
              title={t("login.title")}
              onSubmit={(e) => {
                e.preventDefault();
                const email = value(e, "email"),
                  password = value(e, "password");
                void run(() => api("/auth/login", { email, password }));
              }}
            >
              <label className="block text-sm font-medium text-slate-700">
                {t("login.email")}
                <input className={field} name="email" type="email" autoComplete="username" required />
              </label>
              <label className="block text-sm font-medium text-slate-700">
                {t("login.password")}
                <input className={field} name="password" type="password" autoComplete="current-password" required />
              </label>
              <button className={button} disabled={busy}>
                {t("login.signIn")}
              </button>
            </Form>
            {passkeys && (
              <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  className={secondary}
                  disabled={busy}
                  onClick={() => void run(() => withPasskey("/auth/passkey/options", {}, "/auth/passkey"))}
                >
                  {t("login.passkeySignIn")}
                </button>
                <p className="text-xs text-slate-500">{t("login.passkeySignInHint")}</p>
              </div>
            )}
          </>
        )}
        {step.at === "password" && (
          <Form
            title={t("login.newPasswordTitle")}
            hint={t("login.newPasswordHint", { min: MIN_PASSWORD })}
            onSubmit={(e) => {
              e.preventDefault();
              const password = value(e, "password");
              void run(() => api("/auth/password", { ticket: step.ticket, password }));
            }}
          >
            <label className="block text-sm font-medium text-slate-700">
              {t("login.newPassword")}
              <input
                className={field}
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={MIN_PASSWORD}
                required
              />
            </label>
            <button className={button} disabled={busy}>
              {t("login.save")}
            </button>
          </Form>
        )}
        {step.at === "enroll" && (
          <Form
            title={t("login.enrollTitle")}
            hint={t("login.enrollHint")}
            onSubmit={(e) => {
              e.preventDefault();
              const code = value(e, "code");
              void run(() => api("/auth/enroll", { ticket: step.ticket, code }));
            }}
          >
            {qr && <img src={qr} alt="" width={192} height={192} className="mx-auto" />}
            <p className="text-xs text-slate-500">{t("login.key")}</p>
            <CopyLine value={step.secret} label={t("login.key")} />
            <CodeField />
            <button className={button} disabled={busy}>
              {t("login.confirm")}
            </button>
          </Form>
        )}
        {step.at === "totp" && (
          <>
            {step.methods.includes("totp") ? (
              <Form
                title={t("login.totpTitle")}
                hint={step.methods.includes("passkey") && passkeys ? t("login.totpOrPasskeyHint") : t("login.totpHint")}
                onSubmit={(e) => {
                  e.preventDefault();
                  const code = value(e, "code");
                  void run(() => api("/auth/totp", { ticket: step.ticket, code }));
                }}
              >
                <CodeField />
                <button className={button} disabled={busy}>
                  {t("login.signIn")}
                </button>
              </Form>
            ) : (
              <div className="mt-2 space-y-4">
                <h1 className="text-xl font-bold tracking-tight text-brand-600">{t("login.passkeyTitle")}</h1>
                <p className="text-sm text-slate-600">{t("login.passkeyHint")}</p>
              </div>
            )}
            {step.methods.includes("passkey") && passkeys && (
              <button
                type="button"
                className={`${secondary} mt-4`}
                disabled={busy}
                onClick={() =>
                  void run(() =>
                    withPasskey("/auth/passkey/options", { ticket: step.ticket }, "/auth/passkey", {
                      ticket: step.ticket,
                    }),
                  )
                }
              >
                {t("login.usePasskey")}
              </button>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        {step.at !== "login" && (
          <button
            type="button"
            className="mt-4 text-sm text-slate-500 underline-offset-4 hover:text-brand-600 hover:underline"
            onClick={() => {
              setStep({ at: "login" });
              setError(null);
            }}
          >
            {t("login.startAgain")}
          </button>
        )}
      </div>
    </main>
  );
}

function Form({
  title,
  hint,
  onSubmit,
  children,
}: {
  title: string;
  hint?: string;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
}) {
  return (
    <form onSubmit={onSubmit} className="mt-2 space-y-4">
      <h1 className="text-xl font-bold tracking-tight text-brand-600">{title}</h1>
      {hint && <p className="text-sm text-slate-600">{hint}</p>}
      {children}
    </form>
  );
}

function CodeField() {
  return (
    <label className="block text-sm font-medium text-slate-700">
      {t("login.code")}
      <input
        className={`${field} tracking-widest`}
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9 ]{6,7}"
        maxLength={7}
        required
        autoFocus
      />
    </label>
  );
}
