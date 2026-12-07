"use client";

import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { button, card, field, heading, quiet, when } from "@/components/shell";
import { Dialog } from "@/components/fold";
import { api, ApiError } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";
import { passkeyErrorCode, passkeysSupported, withPasskey } from "@/lib/passkeys";

interface Account {
  passkeys: unknown[];
  freshUntil: string | null;
}

const isFresh = (a: Account | null) => !!a?.freshUntil && new Date(a.freshUntil) > new Date();

/** The signed-in person's account as far as confirming goes: whether the session is confirmed, and until when. */
function useAccount() {
  const [account, setAccount] = useState<Account | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(async () => setAccount(await api<Account>("/account")), []);
  useEffect(() => {
    void load().catch(() => setProblem(errorText("error")));
  }, [load]);
  return { account, problem, setProblem, load };
}

/**
 * Confirming it's you again (the password and the authenticator's code, or a passkey) for what the
 * API only does within ten minutes of a second step: changing the team, MCP tokens that may change
 * things, adding a passkey. Shows until when the session is confirmed, or the form to confirm.
 * `card` stands on a page; `bare` sits in a dialog; `nested` sits inside another form (a dialog's
 * form): its fields then belong to a form of their own outside it, so they neither block nor send it.
 * `onFresh` hears when the session is confirmed (with until when).
 */
export function ConfirmAgain({
  hint,
  mode = "card",
  onFresh,
  titled = true,
}: {
  hint: string;
  mode?: "card" | "bare" | "nested";
  onFresh?: (until: string) => void;
  /** Off in a dialog that already bears the title. */
  titled?: boolean;
}) {
  const { account, problem, setProblem, load } = useAccount();
  const [busy, setBusy] = useState(false);
  const [supported, setSupported] = useState(false);
  const [mounted, setMounted] = useState(false);
  const formId = useId();
  useEffect(() => {
    setSupported(passkeysSupported());
    setMounted(true);
  }, []);
  const fresh = isFresh(account);
  useEffect(() => {
    if (fresh && account?.freshUntil) onFresh?.(account.freshUntil);
  }, [fresh, account?.freshUntil]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setProblem(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setProblem(errorText(err instanceof ApiError ? err.code : passkeyErrorCode(err)));
    } finally {
      setBusy(false);
    }
  }

  function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // A nested form's submit must not reach the dialog's form around it (React passes it up its tree).
    e.stopPropagation();
    const f = new FormData(e.currentTarget);
    const target = e.currentTarget;
    void run(async () => {
      await api("/account/confirm", { password: String(f.get("password") ?? ""), code: String(f.get("code") ?? "") });
      target.reset();
    });
  }

  if (!account)
    return problem ? (
      <p role="alert" className="text-sm text-red-800">
        {problem}
      </p>
    ) : null;
  const fields = (
    <>
      <label className="grid gap-1">
        {t("login.password")}
        <input
          form={formId}
          className={field}
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </label>
      <label className="grid gap-1">
        {t("login.code")}
        <input
          form={formId}
          className={`${field} tracking-widest`}
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 ]{6,7}"
          maxLength={7}
          required
        />
      </label>
      <button form={formId} type="submit" className={button} disabled={busy}>
        {t("account.confirm")}
      </button>
    </>
  );
  const body = (
    <>
      {problem && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-red-800">
          {problem}
        </p>
      )}
      {fresh ? (
        <p className="text-slate-600">{t("confirmAgain.until", { until: when(account.freshUntil) })}</p>
      ) : (
        <>
          <p className="text-slate-600">{hint}</p>
          {mode === "nested" ? (
            <>
              {mounted && createPortal(<form id={formId} onSubmit={confirm} />, document.body)}
              <div className="flex flex-wrap items-end gap-3">{fields}</div>
            </>
          ) : (
            <form id={formId} className="flex flex-wrap items-end gap-3" onSubmit={confirm}>
              {fields}
            </form>
          )}
          {supported && account.passkeys.length > 0 && (
            <button
              type="button"
              className={quiet}
              disabled={busy}
              onClick={() =>
                void run(() => withPasskey("/account/confirm/passkey-options", {}, "/account/confirm/passkey"))
              }
            >
              {t("account.confirmWithPasskey")}
            </button>
          )}
        </>
      )}
    </>
  );
  if (mode === "card") {
    return (
      <section className={`${card} space-y-2 px-4 py-3 text-sm`}>
        <h2 className={heading}>{t("confirmAgain.title")}</h2>
        {body}
      </section>
    );
  }
  return (
    <section
      className={`space-y-2 text-sm ${mode === "nested" && !fresh ? "rounded-xl border border-slate-200 px-3 py-3" : ""}`}
    >
      {!fresh && titled && <h3 className="font-medium text-slate-800">{t("confirmAgain.title")}</h3>}
      {body}
    </section>
  );
}

/**
 * The same as one line for a page's header: "Confirmed until 14:20", or a "Confirm it's you" button
 * that opens the confirming in a dialog.
 */
export function ConfirmAgainLine({ hint }: { hint: string }) {
  const { account, problem, load } = useAccount();
  const [open, setOpen] = useState(false);
  if (!account)
    return problem ? (
      <span role="alert" className="text-sm text-red-800">
        {problem}
      </span>
    ) : null;
  const fresh = isFresh(account);
  return (
    <>
      {fresh ? (
        <span className="text-sm text-slate-600">{t("confirmAgain.until", { until: when(account.freshUntil) })}</span>
      ) : (
        <button type="button" className={quiet} onClick={() => setOpen(true)}>
          {t("confirmAgain.title")}
        </button>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} title={t("confirmAgain.title")} size="md">
        <ConfirmAgain
          hint={hint}
          mode="bare"
          titled={false}
          onFresh={() => {
            setOpen(false);
            void load();
          }}
        />
      </Dialog>
    </>
  );
}
