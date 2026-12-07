"use client";

import { useCallback, type FormEvent } from "react";
import { More } from "@/components/parts";
import { Alert, button, card, field, useMay, useData } from "@/components/shell";
import { useConfirm } from "@/components/dialog";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

const PROVIDERS = ["google", "microsoft", "github"] as const;
type Provider = (typeof PROVIDERS)[number];
interface App {
  configured: boolean;
  clientId: string | null;
  tenant: string | null;
  updatedAt: string | null;
  redirectUrl: string | null;
}

/** The platform's sign-in apps at Google, Microsoft and GitHub; the switches are above. */
export function SignInApps() {
  const load = useCallback(() => api<{ apps: Record<Provider, App> }>("/settings/sign-in-apps"), []);
  const { data, error, busy, act } = useData(load);
  const write = useMay("settings");
  const ask = useConfirm();
  async function remove(p: Provider) {
    const ok = await ask.confirm({
      title: t("settings.signInApps.remove"),
      body: t("settings.signInApps.removeConfirm"),
      confirmLabel: t("settings.signInApps.remove"),
      danger: true,
    });
    if (ok) void act(() => api(`/settings/sign-in-apps/${p}`, undefined, "DELETE"));
  }

  function save(p: Provider, e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const secret = String(f.get("clientSecret") ?? "").trim();
    const tenant = String(f.get("tenant") ?? "").trim();
    void act(() =>
      api(`/settings/sign-in-apps/${p}`, undefined, "PUT", {
        clientId: String(f.get("clientId") ?? "").trim(),
        ...(secret ? { clientSecret: secret } : {}),
        ...(p === "microsoft" && tenant ? { tenant } : {}),
      }),
    );
  }

  return (
    <section className={`${card} mt-4 px-4 py-3`}>
      {ask.element}
      <h2 className="mb-1 font-semibold">{t("settings.signInApps.title")}</h2>
      <More text={t("settings.signInApps.intro")} className="mb-3 text-sm text-slate-500" />
      <Alert text={error} />
      {data &&
        PROVIDERS.map((p) => {
          const a = data.apps[p];
          return (
            <form key={p} className="mb-4 grid gap-3 text-sm sm:grid-cols-2" onSubmit={(e) => save(p, e)}>
              <h3 className="font-medium sm:col-span-2">
                {t(`settings.signInApps.${p}`)} ·{" "}
                {a.configured ? t("settings.signInApps.configured") : t("settings.signInApps.missing")}
              </h3>
              <label className="flex flex-col gap-1">
                <span>{t("settings.signInApps.clientId")}</span>
                <input
                  className={field}
                  name="clientId"
                  required
                  defaultValue={a.clientId ?? ""}
                  disabled={!write || busy}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span>{t("settings.signInApps.clientSecret")}</span>
                <input
                  className={field}
                  name="clientSecret"
                  type="password"
                  autoComplete="off"
                  placeholder={a.configured ? t("settings.signInApps.secretKept") : ""}
                  disabled={!write || busy}
                />
              </label>
              {p === "microsoft" && (
                <label className="flex flex-col gap-1">
                  <span>{t("settings.signInApps.tenant")}</span>
                  <input
                    className={field}
                    name="tenant"
                    defaultValue={a.tenant ?? "common"}
                    disabled={!write || busy}
                  />
                </label>
              )}
              {a.redirectUrl && (
                <p className="text-slate-500 sm:col-span-2">
                  {t("settings.signInApps.redirect")} <code>{a.redirectUrl}</code>
                </p>
              )}
              {write && (
                <div className="flex gap-2 sm:col-span-2">
                  <button className={button} disabled={busy}>
                    {t("settings.signInApps.save")}
                  </button>
                  {a.configured && (
                    <button type="button" className={button} disabled={busy} onClick={() => void remove(p)}>
                      {t("settings.signInApps.remove")}
                    </button>
                  )}
                </div>
              )}
            </form>
          );
        })}
    </section>
  );
}
