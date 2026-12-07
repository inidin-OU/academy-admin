"use client";

/** The settings tab: mode, key service, time-stamps and options, folded by part, with one save. */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useConfirm } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { ModeField } from "@/components/content-credentials-mode";
import { More, Steps } from "@/components/parts";
import { Alert, button, card, danger, field } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { day, why, type Act, type Settings } from "./model";

const mono = `${field} font-mono text-xs`;
const hint = "text-xs text-slate-500";
const on = (v: boolean) => (v ? t("contentCredentials.on") : t("contentCredentials.off"));

/** The mode and where the key is. */
function ModeKeyFold({
  c,
  first,
  keySource,
  setKeySource,
}: {
  c: Settings | null;
  first: boolean;
  keySource: "server" | "okms";
  setKeySource: (k: "server" | "okms") => void;
}) {
  return (
    <Fold
      id="mode"
      title={t("contentCredentials.parts.modeKey")}
      open={first}
      meta={`${t(`contentCredentials.modes.${c?.mode ?? "test"}`)} · ${t(`contentCredentials.keySources.${keySource}`)}`}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <ModeField initial={c?.mode ?? "test"} />
        <label className="grid min-w-0 gap-1">
          {t("contentCredentials.keyAt")}
          <select
            className={`${field} w-full min-w-0`}
            value={keySource}
            onChange={(e) => setKeySource(e.target.value as "server" | "okms")}
          >
            {(["okms", "server"] as const).map((k) => (
              <option key={k} value={k}>
                {t(`contentCredentials.keySources.${k}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
    </Fold>
  );
}

/** The key service's address and the key's names in it. */
function OkmsIds({ c }: { c: Settings | null }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="grid gap-1">
        {t("contentCredentials.endpoint")}
        <input
          className={field}
          name="endpoint"
          type="url"
          required
          defaultValue={c?.okms?.endpoint ?? ""}
          placeholder="https://"
        />
        <span className={hint}>{t("contentCredentials.endpointHint")}</span>
      </label>
      <label className="grid gap-1">
        {t("contentCredentials.okmsId")}
        <input className={mono} name="okmsId" required defaultValue={c?.okms?.okmsId ?? ""} spellCheck={false} />
      </label>
      <label className="grid gap-1">
        {t("contentCredentials.keyId")}
        <input className={mono} name="keyId" required defaultValue={c?.okms?.keyId ?? ""} spellCheck={false} />
      </label>
    </div>
  );
}

/** The access to the key service: its certificate and its key, which is kept once given. */
function OkmsAccess({ c, keyKept }: { c: Settings | null; keyKept: boolean }) {
  return (
    <>
      <label className="grid gap-1">
        {t("contentCredentials.clientCert")}
        <textarea
          className={mono}
          name="clientCert"
          required
          rows={5}
          spellCheck={false}
          defaultValue={c?.okms?.clientCert ?? ""}
          placeholder="-----BEGIN CERTIFICATE-----"
        />
        {c?.okms?.access ? (
          <span className={hint}>
            {t("contentCredentials.accessOf", {
              subject: c.okms.access.subject,
              to: day(c.okms.access.notAfter),
            })}
          </span>
        ) : null}
      </label>
      <label className="grid gap-1">
        {t("contentCredentials.clientKey")}
        <textarea
          className={mono}
          name="clientKey"
          required={!keyKept}
          rows={4}
          spellCheck={false}
          autoComplete="off"
          placeholder="-----BEGIN PRIVATE KEY-----"
        />
        <span className={hint}>
          {keyKept ? t("contentCredentials.clientKeyKept") : t("contentCredentials.clientKeyHint")}
        </span>
      </label>
    </>
  );
}

/** The key service (OKMS): where, which key, and the access to it. */
function OkmsFold({ c, first, keyKept }: { c: Settings | null; first: boolean; keyKept: boolean }) {
  return (
    <Fold
      id="okms"
      title={t("contentCredentials.parts.okms")}
      open={first || !c?.okms}
      meta={c?.okms ? `${c.okms.endpoint} · ${c.okms.keyId}` : t("contentCredentials.parts.okmsNone")}
      tone={c?.okms ? "default" : "warn"}
    >
      <OkmsIds c={c} />
      <OkmsAccess c={c} keyKept={keyKept} />
    </Fold>
  );
}

/** The time-stamp authority and its header. */
function TimeStampsFold({ c }: { c: Settings | null }) {
  return (
    <Fold id="time-stamps" title={t("contentCredentials.tsa")} meta={c?.tsaUrl ?? t("contentCredentials.tsaNone")}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">
          {t("contentCredentials.tsaUrl")}
          <input className={field} name="tsaUrl" type="url" defaultValue={c?.tsaUrl ?? ""} placeholder="https://" />
          <span className={hint}>{t("contentCredentials.tsaUrlHint")}</span>
        </label>
        <label className="grid gap-1">
          {t("contentCredentials.tsaHeader")}
          <input className={field} name="tsaHeader" autoComplete="off" spellCheck={false} />
          <span className={hint}>
            {c?.hasTsaHeader ? t("contentCredentials.tsaHeaderKept") : t("contentCredentials.tsaHeaderHint")}
          </span>
          {c?.hasTsaHeader ? (
            <span className="flex items-center gap-2">
              <input type="checkbox" name="tsaHeaderRemove" />
              {t("contentCredentials.tsaHeaderRemove")}
            </span>
          ) : null}
        </label>
      </div>
    </Fold>
  );
}

/** Compressing and the reading of signed uploads. */
function OptionsFold({ c }: { c: Settings | null }) {
  return (
    <Fold
      id="options"
      title={t("contentCredentials.parts.options")}
      meta={`${t("contentCredentials.compress")}: ${on(c?.compress ?? true)} · ${t("contentCredentials.ingestSigned")}: ${(c?.ingestSigned ?? false) ? t("contentCredentials.ingestOn") : t("contentCredentials.ingestOff")}`}
    >
      <label className="flex items-center gap-2">
        <input type="checkbox" name="compress" defaultChecked={c?.compress ?? true} />
        {t("contentCredentials.compressLabel")}
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" name="ingestSigned" defaultChecked={c?.ingestSigned ?? false} />
        <span>
          {t("contentCredentials.ingestLabel")}
          <More text={t("contentCredentials.ingestHint")} className="block text-xs text-slate-500" />
        </span>
      </label>
    </Fold>
  );
}

/** The settings, folded by part, with one save. A field the browser finds wrong opens its part. */
export function SettingsForm({ c, busy, act }: { c: Settings | null; busy: boolean; act: Act }) {
  const [keySource, setKeySource] = useState<"server" | "okms">(c?.keySource ?? "okms");
  const [problem, setProblem] = useState<string | null>(null);
  const ask = useConfirm();
  const keyKept = !!c?.okms?.hasClientKey;
  // Nothing set yet: the first parts are open, as the steps begin with them.
  const first = !c;
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    // "invalid" doesn't bubble: caught on its way down, it opens the field's part before the browser shows it.
    const f = form.current;
    if (!f) return;
    const open = (e: Event) => {
      const d = (e.target as HTMLElement).closest("details");
      if (d) d.open = true;
    };
    f.addEventListener("invalid", open, true);
    return () => f.removeEventListener("invalid", open, true);
  }, []);

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const text = (name: string) => String(f.get(name) ?? "").trim();
    setProblem(null);
    const header = text("tsaHeader");
    void api("/content-credentials", undefined, "PUT", {
      mode: text("mode"),
      keySource,
      ...(keySource === "okms"
        ? {
            okms: {
              endpoint: text("endpoint"),
              okmsId: text("okmsId"),
              keyId: text("keyId"),
              clientCert: text("clientCert"),
              ...(text("clientKey") ? { clientKey: text("clientKey") } : {}),
            },
          }
        : {}),
      tsaUrl: text("tsaUrl") || null,
      // Empty keeps the header that is set, unless it is to go.
      ...(header ? { tsaHeader: header } : f.get("tsaHeaderRemove") ? { tsaHeader: null } : {}),
      compress: f.get("compress") === "on",
      ingestSigned: f.get("ingestSigned") === "on",
    })
      .then(() => act(async () => undefined))
      .catch((err: unknown) => setProblem(why(err)));
  }
  async function remove() {
    if (
      !(await ask.confirm({
        title: t("contentCredentials.removeAll"),
        body: t("contentCredentials.removeConfirm"),
        danger: true,
      }))
    )
      return;
    void act(() => api("/content-credentials", undefined, "DELETE"));
  }

  return (
    <div className="space-y-4 text-sm">
      {ask.element}
      <div className={`${card} px-4 py-3`}>
        <Steps
          items={(["step1", "step2", "step3", "step4"] as const).map((k) => ({ title: t(`contentCredentials.${k}`) }))}
        />
      </div>
      {/* A required field in a closed part: open the part so the browser can show the field. */}
      <form ref={form} onSubmit={save} className="space-y-2">
        <ModeKeyFold c={c} first={first} keySource={keySource} setKeySource={setKeySource} />
        {keySource === "okms" ? <OkmsFold c={c} first={first} keyKept={keyKept} /> : null}
        <TimeStampsFold c={c} />
        <OptionsFold c={c} />
        <Alert text={problem} />
        <div className="flex flex-wrap gap-2 pt-2">
          <button type="submit" className={button} disabled={busy}>
            {t("contentCredentials.save")}
          </button>
          {c ? (
            <button type="button" className={`${danger} ml-auto`} disabled={busy} onClick={() => void remove()}>
              {t("contentCredentials.removeAll")}
            </button>
          ) : null}
        </div>
      </form>
    </div>
  );
}
