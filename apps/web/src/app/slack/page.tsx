"use client";

import type { FormEvent } from "react";
import { Alert, button, card, field, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { CopyLine } from "@/components/copy-line";
import { useConfirm } from "@/components/dialog";
import { Steps } from "@/components/parts";

interface Slack {
  configured: boolean;
  clientId: string | null;
  updatedAt: string | null;
  eventsUrl: string | null;
  redirectUrl: string | null;
}
const load = () => api<{ slack: Slack }>("/slack").then((r) => r.slack);

/** The platform's Slack app as two numbered steps: the addresses to enter at Slack, then its client id and secrets. */
export default function SlackPage() {
  return (
    <Shell>
      <SlackBody />
    </Shell>
  );
}

function SlackBody() {
  const { data, error, busy, act } = useData(load);
  const write = useMay("slack");
  const ask = useConfirm();

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const text = (k: string) => String(f.get(k) ?? "").trim();
    void act(() =>
      api("/slack", undefined, "PUT", {
        clientId: text("clientId"),
        ...(text("clientSecret") ? { clientSecret: text("clientSecret") } : {}),
        ...(text("signingSecret") ? { signingSecret: text("signingSecret") } : {}),
      }),
    );
  }

  if (!data)
    return (
      <>
        <Title title={t("slack.title")} />
        <Alert text={error} />
      </>
    );
  return (
    <>
      <Title title={t("slack.title")} intro={t("slack.intro")} />
      <Alert text={error} />
      <p className="text-sm text-slate-600">
        {data.configured ? t("slack.configured", { at: when(data.updatedAt) }) : t("slack.notConfigured")}
      </p>
      {ask.element}
      <section className={`${card} px-4 py-4`}>
        <Steps
          items={[
            {
              title: t("slack.urlsHint"),
              body:
                data.eventsUrl && data.redirectUrl ? (
                  <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
                    <dt className="text-slate-500">{t("slack.eventsUrl")}</dt>
                    <dd>
                      <CopyLine value={data.eventsUrl} label={t("slack.eventsUrl")} />
                    </dd>
                    <dt className="text-slate-500">{t("slack.redirectUrl")}</dt>
                    <dd>
                      <CopyLine value={data.redirectUrl} label={t("slack.redirectUrl")} />
                    </dd>
                  </dl>
                ) : (
                  <p className="text-amber-800">{t("slack.noPortalUrl")}</p>
                ),
            },
            {
              title: t("slack.secretsStep"),
              body: (
                <form key={data.updatedAt ?? "new"} onSubmit={save} className="grid gap-3 pt-1 sm:grid-cols-2">
                  <label className="grid gap-1 sm:col-span-2">
                    {t("slack.clientId")}
                    <input
                      className={field}
                      name="clientId"
                      required
                      pattern="[0-9]+\.[0-9]+"
                      defaultValue={data.clientId ?? ""}
                      disabled={!write}
                      autoComplete="off"
                    />
                  </label>
                  <label className="grid gap-1">
                    {t("slack.clientSecret")}
                    <input
                      className={field}
                      name="clientSecret"
                      type="password"
                      minLength={16}
                      placeholder={data.configured ? t("slack.secretKept") : ""}
                      disabled={!write}
                      autoComplete="new-password"
                    />
                  </label>
                  <label className="grid gap-1">
                    {t("slack.signingSecret")}
                    <input
                      className={field}
                      name="signingSecret"
                      type="password"
                      minLength={16}
                      placeholder={data.configured ? t("slack.secretKept") : ""}
                      disabled={!write}
                      autoComplete="new-password"
                    />
                  </label>
                  <p className="text-slate-500 sm:col-span-2">{t("slack.secretsHint")}</p>
                  <div className="flex gap-2 sm:col-span-2">
                    <button className={button} disabled={busy || !write}>
                      {t("slack.save")}
                    </button>
                    {data.configured && (
                      <button
                        type="button"
                        className={quiet}
                        disabled={busy || !write}
                        onClick={() =>
                          void (async () => {
                            if (
                              await ask.confirm({
                                title: t("slack.remove"),
                                body: <p>{t("slack.removeConfirm")}</p>,
                                confirmLabel: t("slack.remove"),
                                danger: true,
                              })
                            )
                              await act(() => api("/slack", undefined, "DELETE"));
                          })()
                        }
                      >
                        {t("slack.remove")}
                      </button>
                    )}
                  </div>
                </form>
              ),
            },
          ]}
        />
      </section>
    </>
  );
}
