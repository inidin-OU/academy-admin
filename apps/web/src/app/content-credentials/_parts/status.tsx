"use client";

/** The status tab: what is set and what the portal made of it. */
import { Fact, Facts } from "@/components/parts";
import { card } from "@/components/shell";
import { t } from "@/lib/i18n";
import { day, moment, type Settings } from "./model";

/** The state as words: signing, failed, off or waiting; a certificate that ends soon; time-stamps missed. */
function StatusNotes({ c }: { c: Settings }) {
  const days = c.chain?.notAfter ? Math.floor((new Date(c.chain.notAfter).getTime() - Date.now()) / 86_400_000) : null;
  return (
    <>
      <p
        role="status"
        className={`rounded-lg px-3 py-2 ${c.state === "active" ? "bg-emerald-50 text-emerald-900" : c.state === "failed" ? "bg-red-50 text-red-900" : c.state === "off" ? "bg-slate-100 text-slate-800" : "bg-amber-50 text-amber-900"}`}
      >
        {c.state === "active"
          ? t("contentCredentials.active", { at: moment(c.loadedAt!) })
          : c.state === "failed"
            ? t("contentCredentials.failed", { why: c.loadError ?? "" })
            : c.state === "off"
              ? t("contentCredentials.switchedOff")
              : t("contentCredentials.pending")}
      </p>
      {days !== null && days < 45 && !c.chain?.isTest ? (
        <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 font-semibold text-amber-900">
          {t("contentCredentials.expires", { days: String(Math.max(0, days)) })}
        </p>
      ) : null}
      {c.timeStampsMissed > 0 ? (
        <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
          {t("contentCredentials.tsaMissed", { n: String(c.timeStampsMissed) })}
        </p>
      ) : null}
    </>
  );
}

/** The settings in use: mode, key service, key, signer, time-stamps and options. */
function CurrentFacts({ c }: { c: Settings }) {
  return (
    <div className={`${card} px-4 py-3`}>
      <h2 className="mb-2 text-sm font-semibold text-slate-900">{t("contentCredentials.current")}</h2>
      <Facts>
        <Fact label={t("contentCredentials.mode")}>
          {t(`contentCredentials.modes.${c.mode}`)}
          <span className="block text-xs text-slate-500">{t(`contentCredentials.modeHints.${c.mode}`)}</span>
        </Fact>
        <Fact label={t("contentCredentials.keyAt")}>
          <span className="break-all">
            {t(`contentCredentials.keySources.${c.keySource}`)}
            {c.okms ? (
              <span className="block text-xs text-slate-500">
                {c.okms.endpoint}, {c.okms.keyId}
              </span>
            ) : null}
          </span>
        </Fact>
        {c.keyProtection ? <Fact label={t("contentCredentials.keyProtection")}>{c.keyProtection}</Fact> : null}
        {c.keySource === "okms" ? (
          c.chain ? (
            <>
              <Fact label={t("contentCredentials.signer")}>
                <span className="break-all">{c.chain.subject ?? "…"}</span>
                {c.chain.isTest ? (
                  <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
                    {t("contentCredentials.testMark")}
                  </span>
                ) : null}
              </Fact>
              <Fact label={t("contentCredentials.issuer")}>
                <span className="break-all">{c.chain.issuer ?? "…"}</span>
              </Fact>
              <Fact label={t("contentCredentials.validUntil")}>{c.chain.notAfter ? day(c.chain.notAfter) : "…"}</Fact>
            </>
          ) : (
            <Fact label={t("contentCredentials.signer")}>{t("contentCredentials.noChain")}</Fact>
          )
        ) : null}
        <Fact label={t("contentCredentials.tsa")}>
          <span className="break-all">{c.tsaUrl ?? t("contentCredentials.tsaNone")}</span>
        </Fact>
        <Fact label={t("contentCredentials.compress")}>
          {c.compress ? t("contentCredentials.on") : t("contentCredentials.off")}
        </Fact>
        <Fact label={t("contentCredentials.ingestSigned")}>
          {c.ingestSigned ? t("contentCredentials.ingestOn") : t("contentCredentials.ingestOff")}
        </Fact>
      </Facts>
    </div>
  );
}

/** What is set and what the portal made of it: the state first, then the settings in use. */
export function Status({ c }: { c: Settings | null }) {
  if (!c) return <p className="text-sm text-slate-600">{t("contentCredentials.noSettings")}</p>;
  return (
    <section className="space-y-3 text-sm" aria-label={t("contentCredentials.current")}>
      <StatusNotes c={c} />
      <CurrentFacts c={c} />
    </section>
  );
}
