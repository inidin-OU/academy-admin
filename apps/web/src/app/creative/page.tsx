"use client";

import type { FormEvent } from "react";
import { Alert, button, card, danger, field, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { useConfirm } from "@/components/dialog";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

interface Trainer {
  accountId: string;
  name: string;
  email: string;
  since: string;
}
interface Creative {
  enabled: boolean;
  trainers: Trainer[];
}
const load = () => api<Creative>("/creative");

/** The platform's Creative Space: its switch and trainers (the portal's ADR 0450). */
export default function CreativePage() {
  return (
    <Shell>
      <CreativeBody />
    </Shell>
  );
}

function CreativeBody() {
  const { data, error, busy, act } = useData(load);
  const write = useMay("creative");
  const ask = useConfirm();
  async function toggle(c: Creative) {
    const label = t(c.enabled ? "creative.switchOff" : "creative.switchOn");
    const ok = await ask.confirm({
      title: label,
      body: t("creative.switchConfirm", { state: c.enabled ? "off" : "on" }),
      confirmLabel: label,
      danger: c.enabled,
    });
    if (ok) void act(() => api("/creative/enabled", { enabled: !c.enabled }, "PUT"));
  }
  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    void act(() => api("/creative/trainers", { email: String(new FormData(form).get("email")).trim() })).then((r) => {
      if (r) form.reset();
    });
  }
  async function remove(tr: Trainer) {
    const ok = await ask.confirm({
      title: t("creative.remove"),
      body: t("creative.removeConfirm", { email: tr.email }),
      confirmLabel: t("creative.remove"),
      danger: true,
    });
    if (ok) void act(() => api(`/creative/trainers/${tr.accountId}`, undefined, "DELETE"));
  }
  return (
    <>
      {ask.element}
      <Title title={t("creative.title")} intro={t("creative.intro")} />
      <Alert text={error} />
      {data && (
        <>
          <div className={`${card} flex flex-wrap items-center gap-3 px-4 py-3 text-sm`}>
            <span className="font-medium">{t(data.enabled ? "creative.on" : "creative.off")}</span>

            <span className="flex-1" />
            {write && (
              <button
                type="button"
                className={data.enabled ? quiet : button}
                disabled={busy}
                onClick={() => void toggle(data)}
              >
                {t(data.enabled ? "creative.switchOff" : "creative.switchOn")}
              </button>
            )}
          </div>
          <h2 className="font-semibold text-slate-900">{t("creative.trainers")}</h2>
          {write && (
            <form onSubmit={add} className="flex flex-wrap gap-2">
              <input
                className={`${field} min-w-72`}
                name="email"
                type="email"
                required
                maxLength={320}
                placeholder={t("creative.email")}
                aria-label={t("creative.email")}
              />
              <button className={button} disabled={busy}>
                {t("creative.add")}
              </button>
            </form>
          )}
          {data.trainers.length === 0 && <p className="text-sm text-slate-500">{t("creative.none")}</p>}
          {data.trainers.length > 0 && (
            <ul className={`${card} divide-y divide-slate-100 text-sm`}>
              {data.trainers.map((tr) => (
                <li key={tr.accountId} className="flex flex-wrap items-center gap-x-3 px-4 py-2">
                  <span className="font-medium">{tr.name || tr.email}</span>
                  <span className="text-slate-600">{tr.email}</span>
                  <span className="text-xs text-slate-400">{t("creative.since", { at: when(tr.since) })}</span>
                  <span className="flex-1" />
                  {write && (
                    <button type="button" className={danger} disabled={busy} onClick={() => void remove(tr)}>
                      {t("creative.remove")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
