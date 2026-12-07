"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, field, quiet, when } from "@/components/shell";
import { ConfirmDialog, FormDialog, useDialog, type DialogState } from "@/components/dialog";
import { Fact, Facts } from "@/components/parts";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

/** As the console's GET /api/organisations/:id/review-model answers (review-models.ts). */
interface ReviewModel {
  url: string;
  model: string;
  server: "vllm" | "ollama" | "llamacpp" | null;
  address: string | null;
  certificate: string | null;
  hasKey: boolean;
  hasCa: boolean;
  state: "ok" | "changed" | "failed";
  error: string | null;
  checkedAt: string | null;
  setBy: string | null;
  setAt: string;
  enabled: boolean;
  switchedAt: string | null;
  switchedBy: string | null;
}

const SERVERS: Record<string, string> = { vllm: "vLLM", ollama: "Ollama", llamacpp: "llama.cpp" };

/**
 * The review model the platform runs for the organisation in its own network (the portal's ADR
 * 0486): set, checked and removed here; the organisation sees only the model and switches it on and
 * off itself, which is shown, not changed, here.
 */
export function OrganisationReviewModel({ orgId, canWrite }: { orgId: string; canWrite: boolean }) {
  const [data, setData] = useState<{ available: boolean; model: ReviewModel | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const edit = useDialog();
  const remove = useDialog();
  const base = `/organisations/${orgId}/review-model`;
  const load = useCallback(
    () =>
      api<{ available: boolean; model: ReviewModel | null }>(base).then(setData, (e: unknown) => setError(String(e))),
    [base],
  );
  useEffect(() => void load(), [load]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <Alert text={error} />;
  if (!data.available) return <p className="text-sm text-slate-500">{t("organisations.reviewModel.unavailable")}</p>;
  const m = data.model;
  return (
    <div className="space-y-3 text-sm" data-testid="org-review-model">
      <h3 className="pt-2 font-semibold">{t("organisations.reviewModel.title")}</h3>
      <p className="text-slate-600">{t("organisations.reviewModel.intro")}</p>
      <Alert text={error} />
      {m ? <ReviewFacts m={m} /> : <p className="text-slate-500">{t("organisations.reviewModel.none")}</p>}
      {canWrite && (
        <div className="flex flex-wrap gap-3">
          <button type="button" className={quiet} disabled={busy} onClick={() => edit.show()}>
            {t(m ? "organisations.reviewModel.change" : "organisations.reviewModel.setUp")}
          </button>
          {m && (
            <>
              <button
                type="button"
                className={quiet}
                disabled={busy}
                onClick={() => void run(() => api(`${base}/check`, {}))}
              >
                {t("organisations.reviewModel.check")}
              </button>
              <button type="button" className={quiet} disabled={busy} onClick={() => remove.show()}>
                {t("organisations.reviewModel.remove")}
              </button>
            </>
          )}
        </div>
      )}
      <ReviewDialog dialog={edit} m={m} base={base} onDone={load} />
      <ConfirmDialog
        {...remove.props}
        title={t("organisations.reviewModel.removeTitle")}
        body={t("organisations.reviewModel.removeBody")}
        confirmLabel={t("organisations.reviewModel.remove")}
        danger
        onConfirm={() => run(() => api(base, undefined, "DELETE"))}
      />
    </div>
  );
}

function ReviewFacts({ m }: { m: ReviewModel }) {
  return (
    <Facts>
      <Fact label={t("organisations.reviewModel.server")}>
        <span className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded px-1.5 py-0.5 text-xs ${m.state === "ok" ? "bg-teal-50 text-teal-700" : "bg-amber-100 text-amber-800"}`}
          >
            {t(`organisations.reviewModel.state.${m.state}` as MessageKey)}
          </span>
          {m.server ? SERVERS[m.server] : "—"} · {m.model}
        </span>
      </Fact>
      <Fact label={t("organisations.reviewModel.url")}>
        <span className="break-all">{m.url}</span>
        <span className="block text-slate-500">
          {t("organisations.reviewModel.seen", {
            address: m.address ?? "—",
            certificate: m.certificate ?? "—",
            ca: t(m.hasCa ? "organisations.reviewModel.ownCa" : "organisations.reviewModel.publicCa"),
          })}
          {m.checkedAt && ` · ${t("organisations.reviewModel.checked", { at: when(m.checkedAt) })}`}
        </span>
        {m.error && <span className="block text-amber-800">{m.error}</span>}
      </Fact>
      <Fact label={t("organisations.reviewModel.orgSwitch")}>
        {t(m.enabled ? "organisations.reviewModel.on" : "organisations.reviewModel.off")}
        {m.switchedAt && (
          <span className="block text-slate-500">
            {t("organisations.reviewModel.switched", { at: when(m.switchedAt), by: m.switchedBy ?? "—" })}
          </span>
        )}
      </Fact>
      <Fact label={t("organisations.reviewModel.setLabel")}>
        {t("organisations.reviewModel.set", { at: when(m.setAt), by: m.setBy ?? "—" })}
      </Fact>
    </Facts>
  );
}

/** Sets it up or changes it: the server is checked first (review-models.ts). */
function ReviewDialog({
  dialog,
  m,
  base,
  onDone,
}: {
  dialog: DialogState;
  m: ReviewModel | null;
  base: string;
  onDone: () => Promise<void>;
}) {
  return (
    <FormDialog
      {...dialog.props}
      title={t("organisations.reviewModel.title")}
      description={t("organisations.reviewModel.dialogHint")}
      size="lg"
      onSubmit={async (f) => {
        const apiKey = String(f.get("apiKey") ?? "").trim();
        const ca = String(f.get("caCert") ?? "").trim();
        await api(base, undefined, "PUT", {
          url: String(f.get("url") ?? "").trim(),
          model: String(f.get("model") ?? "").trim(),
          ...(apiKey ? { apiKey } : {}),
          // A set authority stays when the field is left empty, unless it is dropped.
          ...(ca ? { caCert: ca } : f.get("dropCa") || !m?.hasCa ? { caCert: null } : {}),
        });
        await onDone();
      }}
    >
      <div className="grid gap-3">
        <label className="grid gap-1">
          {t("organisations.reviewModel.url")}
          <input
            className={field}
            name="url"
            type="url"
            required
            placeholder="https://192.0.2.21:8443"
            defaultValue={m?.url ?? ""}
            autoFocus
          />
        </label>
        <label className="grid gap-1">
          {t("organisations.reviewModel.model")}
          <input className={field} name="model" required placeholder="qwen3.5:2b" defaultValue={m?.model ?? ""} />
        </label>
        <label className="grid gap-1">
          {t("organisations.reviewModel.key")}
          <input className={field} name="apiKey" type="password" autoComplete="off" minLength={8} />
          {/* Said below the field, not as a placeholder: a placeholder can't be seen once the browser fills the field. */}
          <span className="text-xs text-slate-500">
            {t(m?.hasKey ? "organisations.reviewModel.keySet" : "organisations.reviewModel.keyHint")}
          </span>
        </label>
        <label className="grid gap-1">
          {t("organisations.reviewModel.ca")}
          <textarea
            className={`${field} font-mono text-xs`}
            name="caCert"
            rows={4}
            placeholder={m?.hasCa ? t("organisations.reviewModel.caSet") : "-----BEGIN CERTIFICATE-----"}
          />
          <span className="text-xs text-slate-500">{t("organisations.reviewModel.caHint")}</span>
        </label>
        {m?.hasCa && (
          <label className="flex items-center gap-2">
            <input type="checkbox" name="dropCa" />
            {t("organisations.reviewModel.dropCa")}
          </label>
        )}
      </div>
    </FormDialog>
  );
}
