"use client";

import { isValidElement, useCallback, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ApiError } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";
import { questionLine } from "@/lib/question-line";
import { Alert, button, danger as dangerButton, field, quiet } from "@/components/shell";
import { Dialog, type DialogSize } from "@/components/fold";

export { Dialog } from "@/components/fold";

/**
 * A dialog's open state, and the item it is open for (the row to edit): `const edit = useDialog<Row>()`,
 * `edit.show(row)`, `<FormDialog {...edit.props}>` and `edit.value` inside it.
 */
export function useDialog<T = true>() {
  const [value, setValue] = useState<T | null>(null);
  const show = useCallback((v?: T) => setValue((v ?? true) as T), []);
  const close = useCallback(() => setValue(null), []);
  return { open: value !== null, value, show, close, props: { open: value !== null, onClose: close } };
}

export type DialogState<T = true> = ReturnType<typeof useDialog<T>>;

/** What a dialog's work returns: false keeps it open, something to show (a code, a password) is shown with a Done. */
export type DialogOutcome = boolean | ReactNode | void;

/** The API's own words that add nothing to the code's text (app.ts's error handler). */
const generic = new Set(["check the fields", "check the request", "something went wrong"]);

/**
 * A failure's text: the code's, and what the API said about it when that says more, e.g. why a check
 * of a server failed ("TLS failed: …"), which the code alone ("unreachable") hides.
 */
export function failure(err: unknown): string {
  if (!(err instanceof ApiError)) return errorText("error");
  const text = errorText(err.code);
  const detail = err.detail?.trim();
  if (!detail || err.status >= 500 || generic.has(detail)) return text;
  return t("ui.errorDetail", { text, detail });
}
const showable = (r: unknown): r is ReactNode =>
  r !== undefined &&
  r !== null &&
  typeof r !== "boolean" &&
  (typeof r === "string" || typeof r === "number" || isValidElement(r) || Array.isArray(r));

/**
 * The form in a pop-up for adding and changing. `onSubmit` gets the form's values and does the work.
 * A failure shows inside the dialog; a success closes it, or shows what it returned (a start password,
 * a code shown once) until Done. It asks before it closes once a field was changed.
 */
export function FormDialog({
  open,
  onClose,
  title,
  description,
  size = "md",
  submitLabel,
  busyLabel,
  danger = false,
  disabled = false,
  onSubmit,
  footerStart,
  testId,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  size?: DialogSize;
  submitLabel?: string;
  busyLabel?: string;
  danger?: boolean;
  disabled?: boolean;
  onSubmit: (f: FormData, form: HTMLFormElement) => Promise<DialogOutcome> | DialogOutcome;
  footerStart?: ReactNode;
  testId?: string;
  children: ReactNode;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [result, setResult] = useState<ReactNode>(null);
  const close = () => {
    setError(null);
    setDirty(false);
    setResult(null);
    onClose();
  };
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await onSubmit(new FormData(e.currentTarget), e.currentTarget);
      if (r === false) return;
      setDirty(false);
      if (showable(r)) setResult(r);
      else close();
    } catch (err) {
      setError(failure(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onClose={close}
      title={title}
      description={result ? undefined : description}
      size={size}
      dirty={dirty && !result}
      testId={testId}
      footer={
        result ? (
          <button type="button" className={button} onClick={close} autoFocus>
            {t("ui.done")}
          </button>
        ) : (
          <>
            {footerStart && <div className="mr-auto flex flex-wrap gap-2">{footerStart}</div>}
            <button type="button" className={quiet} onClick={close}>
              {t("ui.cancel")}
            </button>
            <button type="submit" form={id} className={danger ? dangerButton : button} disabled={busy || disabled}>
              {busy ? (busyLabel ?? t("ui.saving")) : (submitLabel ?? t("ui.save"))}
            </button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-3">{result}</div>
      ) : (
        <form
          id={id}
          className="space-y-3"
          onSubmit={(e) => void submit(e)}
          onInput={() => setDirty(true)}
          onChange={() => setDirty(true)}
        >
          {children}
          <Alert text={error} />
        </form>
      )}
    </Dialog>
  );
}

export interface ConfirmOptions {
  title: ReactNode;
  body?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  /** The person types this (an organisation's name) before the button works. */
  typeToConfirm?: string;
  /** A text field for the why (replaces window.prompt). */
  reason?: {
    label: string;
    required?: boolean;
    minLength?: number;
    maxLength?: number;
    defaultValue?: string;
    multiline?: boolean;
    type?: string;
  };
}

/**
 * A yes/no question in a pop-up, replacing window.confirm and window.prompt. `onConfirm` gets the
 * reason typed (or ""); a failure shows in the dialog.
 */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  ...o
}: ConfirmOptions & {
  open: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<DialogOutcome> | DialogOutcome;
}) {
  const [typed, setTyped] = useState("");
  const shut = () => {
    setTyped("");
    onClose();
  };
  return (
    <FormDialog
      open={open}
      onClose={shut}
      title={o.title}
      size="sm"
      danger={o.danger}
      submitLabel={o.confirmLabel ?? t("ui.confirm")}
      disabled={!!o.typeToConfirm && typed.trim() !== o.typeToConfirm.trim()}
      onSubmit={async (f) => {
        const r = await onConfirm(String(f.get("reason") ?? "").trim());
        if (r !== false) setTyped("");
        return r;
      }}
    >
      {o.body && <div className="space-y-2 text-slate-700">{o.body}</div>}
      {o.reason && (
        <label className="grid gap-1">
          {o.reason.label}
          {o.reason.multiline ? (
            <textarea
              className={field}
              name="reason"
              rows={3}
              required={o.reason.required}
              minLength={o.reason.minLength}
              maxLength={o.reason.maxLength}
              defaultValue={o.reason.defaultValue}
              autoFocus
            />
          ) : (
            <input
              className={field}
              name="reason"
              type={o.reason.type ?? "text"}
              required={o.reason.required}
              minLength={o.reason.minLength}
              maxLength={o.reason.maxLength}
              defaultValue={o.reason.defaultValue}
              autoFocus
              step={o.reason.type === "number" ? "any" : undefined}
            />
          )}
        </label>
      )}
      {o.typeToConfirm && (
        <label className="grid gap-1">
          {t("ui.typeToConfirm", { text: o.typeToConfirm })}
          <input
            className={field}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            autoFocus={!o.reason}
          />
        </label>
      )}
    </FormDialog>
  );
}

/**
 * window.confirm and window.prompt as a dialog for an event handler:
 * `const ask = useConfirm()`, `if (!(await ask.confirm({ title }))) return;`, `{ask.element}` in the page.
 * The work after the answer runs in the page as before.
 */
export function useConfirm() {
  const [asked, setAsked] = useState<{ id: number; options: ConfirmOptions } | null>(null);
  const questions = useRef(questionLine<string>());
  const ask = useCallback((o: ConfirmOptions) => questions.current.ask((id) => setAsked({ id, options: o })), []);
  // Each dialog answers only its own question: when a handler asks a second question right after the
  // first (announce → "why so short a notice?"), the first dialog closing must not cancel the second.
  const settle = (id: number, v: string | null) => {
    if (questions.current.settle(id, v)) setAsked((current) => (current?.id === id ? null : current));
  };
  const element = asked && (
    <ConfirmDialog
      key={asked.id}
      open
      onClose={() => settle(asked.id, null)}
      onConfirm={(r) => settle(asked.id, r)}
      {...asked.options}
    />
  );
  return {
    element,
    confirm: async (o: ConfirmOptions) => (await ask(o)) !== null,
    prompt: (o: ConfirmOptions & { reason: NonNullable<ConfirmOptions["reason"]> }) => ask(o),
  };
}
