"use client";

import { type FormEvent } from "react";
import { Alert, button, card, field, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { useConfirm } from "@/components/dialog";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

interface DeeplView {
  configured: boolean;
  keyHint: string | null;
  updatedAt: string | null;
}
const load = () => api<DeeplView>("/deepl");

/** The platform's DeepL key: its own learners translate with it (organisations use their own). */
export default function DeeplPage() {
  return (
    <Shell>
      <DeeplBody />
    </Shell>
  );
}

function DeeplBody() {
  const { data, error, busy, act } = useData(load);
  const write = useMay("ai");
  const ask = useConfirm();

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const apiKey = String(new FormData(form).get("apiKey") ?? "").trim();
    void act(() => api("/deepl", undefined, "PUT", { apiKey })).then((r) => {
      if (r) form.reset();
    });
  }

  if (!data)
    return (
      <>
        <Title title={t("deepl.title")} />
        <Alert text={error} />
      </>
    );
  return (
    <>
      {ask.element}
      <Title title={t("deepl.title")} intro={t("deepl.intro")} />
      <Alert text={error} />
      <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
        <p>
          {data.configured
            ? data.keyHint
              ? t("deepl.set", { hint: data.keyHint })
              : t("deepl.setNoHint")
            : t("deepl.none")}
        </p>
        {data.updatedAt && <p className="text-xs text-slate-500">{t("deepl.updated", { at: when(data.updatedAt) })}</p>}
        {!write && <p className="rounded-lg bg-slate-100 px-3 py-2 text-slate-700">{t("deepl.readOnly")}</p>}
        {write && (
          <form onSubmit={save} className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1">
              {t("deepl.key")}
              <input
                className={field}
                name="apiKey"
                type="password"
                autoComplete="off"
                spellCheck={false}
                required
                minLength={10}
                maxLength={200}
                disabled={!write}
              />
              <span className="text-xs text-slate-500">{t("deepl.keyHint")}</span>
            </label>
            <button className={button} disabled={!write || busy}>
              {t("deepl.save")}
            </button>
            {data.configured && (
              <button
                type="button"
                className={quiet}
                disabled={!write || busy}
                onClick={() =>
                  void ask
                    .confirm({
                      title: t("deepl.remove"),
                      body: t("deepl.removeConfirm"),
                      confirmLabel: t("deepl.remove"),
                      danger: true,
                    })
                    .then((ok) => {
                      if (ok) void act(() => api("/deepl", undefined, "DELETE"));
                    })
                }
              >
                {t("deepl.remove")}
              </button>
            )}
          </form>
        )}
      </section>
    </>
  );
}
