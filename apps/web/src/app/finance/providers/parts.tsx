"use client";

import type { ReactNode } from "react";
import { Alert, quiet, when } from "@/components/shell";
import { FormDialog, useConfirm, type DialogOutcome } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { More, Steps } from "@/components/parts";
import { t } from "@/lib/i18n";
import type { Frame } from "./types";

/**
 * A connected provider folded to one line: its name, a summary (amber when something wants doing),
 * its mode and the dashboard. Opened it shows what it is for, its facts and addresses, and its actions.
 */
export function ProviderFold({
  id,
  title,
  about,
  mode,
  dashboardUrl,
  summary,
  warn,
  frame,
  actions,
  children,
}: {
  id: string;
  title: string;
  about: string;
  mode: string | null;
  dashboardUrl: string | null;
  summary: (string | null | undefined)[];
  warn: boolean;
  frame: Frame;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Fold
      id={id}
      card
      open={frame.open}
      onToggle={(open) => open !== frame.open && frame.onToggle(open)}
      title={title}
      tone={warn ? "warn" : "default"}
      meta={summary.filter(Boolean).join(" · ")}
      aside={
        <>
          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-xs text-emerald-900">
            {t("providers.connected")}
          </span>
          {mode && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">{mode}</span>}
          {dashboardUrl && (
            <a className="text-xs hover:underline" href={dashboardUrl} target="_blank" rel="noreferrer">
              {t("providers.dashboard")} ↗
            </a>
          )}
        </>
      }
    >
      <More text={about} className="text-slate-600" />
      {children}
      {frame.notice && (
        <p role="status" className="text-emerald-800">
          {frame.notice}
        </p>
      )}
      <Alert text={frame.error} />
      {frame.write && actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </Fold>
  );
}

/** The account's key hint and when it was saved, after its name. */
export function KeyLine({ hint, at }: { hint: string; at: string }) {
  return (
    <span className="text-xs text-slate-500">
      · {t("providers.keyHint", { hint })} · {when(at)}
    </span>
  );
}

export function Events({ events }: { events: string[] }) {
  return (
    <ul className="flex flex-wrap gap-1">
      {events.map((e) => (
        <li key={e}>
          <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{e}</code>
        </li>
      ))}
    </ul>
  );
}

export function Remove({ busy, onRemove, name }: { busy: boolean; onRemove: () => void; name: string }) {
  const ask = useConfirm();
  return (
    <>
      {ask.element}
      <button
        type="button"
        className={quiet}
        disabled={busy}
        onClick={() =>
          void ask
            .confirm({
              title: t("providers.remove"),
              body: t("providers.removeConfirm", { name }),
              confirmLabel: t("providers.remove"),
              danger: true,
            })
            .then((ok) => {
              if (ok) onRemove();
            })
        }
      >
        {t("providers.remove")}
      </button>
    </>
  );
}

export const invoicingNote = (on: boolean) => (
  <p className={on ? "text-slate-600" : "text-amber-800"}>
    {on ? t("providers.academyInvoicing") : t("providers.noAcademyInvoicing")}
  </p>
);

/**
 * A provider's keys in a dialog. Changing them shows the fields; adding shows the setup as numbered
 * steps: the addresses to enter at the provider first, then the keys. A failure shows in the dialog.
 */
export function KeysDialog({
  name,
  open,
  adding,
  configured,
  about,
  addresses,
  disabled,
  onClose,
  onSubmit,
  children,
}: {
  name: string;
  open: boolean;
  adding: boolean;
  configured: boolean;
  about: string;
  /** The addresses (and events) to enter at the provider, for the first step when adding. */
  addresses?: ReactNode;
  disabled?: boolean;
  onClose: () => void;
  onSubmit: (f: FormData) => Promise<DialogOutcome>;
  children: ReactNode;
}) {
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      size="lg"
      title={adding ? t("providers.addingTitle", { name }) : t("providers.changeKeysTitle", { name })}
      submitLabel={configured ? t("providers.save") : t("providers.connect")}
      disabled={disabled}
      onSubmit={onSubmit}
    >
      {adding ? (
        <>
          <More text={about} className="text-slate-600" />
          <Steps
            items={[
              ...(addresses ? [{ title: t("providers.steps.addresses", { name }), body: addresses }] : []),
              { title: t("providers.steps.keys", { name }), body: <div className="space-y-3">{children}</div> },
            ]}
          />
        </>
      ) : (
        children
      )}
    </FormDialog>
  );
}
