"use client";

/** Operations → Providers: the page with the register by area and the dialog to add, change or delete a provider. */
import Link from "next/link";
import { useState, type Dispatch, type SetStateAction } from "react";
import { Alert, button, danger, field, quiet, Shell, Title, useMay, useData } from "@/components/shell";
import { ConfirmDialog, FormDialog, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { Rows } from "@/components/parts";
import { api, ApiError } from "@/lib/api";
import { errorText, t, type MessageKey } from "@/lib/i18n";
import { Flags, InternalFields } from "./flags";
import { areaLabel, hint, label, transferLabel, type Form, type Provider, type Saved, type View } from "./model";
import { Row } from "./row";

const load = () => api<View>("/providers");

/**
 * Operations → Providers (the portal's ADR 0359): the service providers that receive personal data.
 * The privacy policy lists the active ones marked for it; Annex 3 of the data processing agreement
 * the active sub-processors. The portal and the website read them within half a minute.
 */
export default function ProvidersPage() {
  return (
    <Shell>
      <Body />
    </Shell>
  );
}

function Body() {
  const { data, error, reload } = useData(load);
  const write = useMay("providers");
  /** The provider being edited, "new" for a new one; its form's values while the dialog is open. */
  const edit = useDialog<Provider | "new">();
  const [form, setForm] = useState<Form | null>(null);
  const remove = useDialog<Provider>();
  const [annex3, setAnnex3] = useState(false);
  const provider = edit.value === "new" ? null : edit.value;

  function open(p: Provider | "new") {
    if (!data) return;
    setForm(formOf(p === "new" ? null : p, data));
    edit.show(p);
  }
  async function done(r: Saved) {
    if (r.annex3) setAnnex3(true);
    await reload();
  }

  return (
    <>
      <Title
        title={t("providerRegister.title")}
        intro={t("providerRegister.intro")}
        actions={
          data &&
          write && (
            <button type="button" className={button} onClick={() => open("new")}>
              + {t("providerRegister.add")}
            </button>
          )
        }
      />
      <Alert text={error} />
      {annex3 && (
        <div
          role="status"
          className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <p className="max-w-3xl">
            {t("providerRegister.annex3Notice")}{" "}
            <Link href="/operator" className="font-medium underline">
              {t("providerRegister.toOperator")}
            </Link>
          </p>
          <button type="button" className="text-amber-800 underline" onClick={() => setAnnex3(false)}>
            {t("providerRegister.dismiss")}
          </button>
        </div>
      )}
      {data && !write && <p className="text-sm text-slate-600">{t("providerRegister.readOnly")}</p>}
      {data && !data.providers.length && <p className="text-sm text-slate-500">{t("providerRegister.none")}</p>}
      <div className="space-y-2">
        {data &&
          data.areas.map((area) => {
            const rows = data.providers.filter((p) => p.area === area);
            if (!rows.length) return null;
            const active = rows.filter((p) => p.active);
            return (
              <Fold
                key={area}
                id={area}
                title={areaLabel(area)}
                meta={t("providerRegister.groupMeta", {
                  active: active.length,
                  privacy: active.filter((p) => p.inPrivacy).length,
                  sub: active.filter((p) => p.dpaSubProcessor).length,
                })}
                aside={
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold tabular-nums text-slate-600">
                    {rows.length}
                  </span>
                }
              >
                <Rows>
                  {rows.map((p) => (
                    <Row key={p.id} p={p} write={write} onEdit={() => open(p)} />
                  ))}
                </Rows>
              </Fold>
            );
          })}
      </div>

      <FormDialog
        {...edit.props}
        size="lg"
        title={provider ? t("providerRegister.editTitle", { name: provider.name }) : t("providerRegister.addTitle")}
        submitLabel={t("providerRegister.save")}
        footerStart={
          provider && (
            <button type="button" className={danger} onClick={() => remove.show(provider)}>
              {t("providerRegister.delete")}
            </button>
          )
        }
        onSubmit={async () => {
          if (!form) return;
          const body = bodyOf(form);
          await done(
            await (provider
              ? api<Saved>(`/providers/${provider.id}`, undefined, "PUT", body)
              : api<Saved>("/providers", body)),
          );
        }}
      >
        {data && form && <ProviderForm view={data} f={form} setF={setForm as Dispatch<SetStateAction<Form>>} />}
      </FormDialog>
      <ConfirmDialog
        {...remove.props}
        danger
        title={t("providerRegister.delete")}
        confirmLabel={t("providerRegister.delete")}
        body={remove.value && t("providerRegister.deleteConfirm", { name: remove.value.name })}
        onConfirm={async () => {
          if (!remove.value) return;
          const r = await api<Saved>(`/providers/${remove.value.id}`, undefined, "DELETE");
          edit.close();
          await done(r);
        }}
      />
    </>
  );
}

function providerPrivacyDraft(p: Provider | null) {
  return {
    transfer: p?.transfer ?? "eea",
    retentionDays: p?.retentionDays === null || p?.retentionDays === undefined ? "" : String(p.retentionDays),
    noTraining: p?.noTraining ?? false,
    privacyUrl: p?.privacyUrl ?? "",
    inPrivacy: p?.inPrivacy ?? true,
    active: p?.active ?? true,
  } satisfies Partial<Form>;
}

function subProcessorDraft(p: Provider | null) {
  return {
    dpaSubProcessor: p?.dpaSubProcessor ?? false,
    dpaService: p?.dpaService ?? "",
    dpaLocation: p?.dpaLocation ?? "",
    dpaWhen: p?.dpaWhen ?? "",
    dpaSince: p?.dpaSince ?? "",
    note: p?.note ?? "",
  } satisfies Partial<Form>;
}

const formOf = (p: Provider | null, view: View): Form => ({
  name: p?.name ?? "",
  legalName: p?.legalName ?? "",
  address: p?.address ?? "",
  country: p?.country ?? "",
  area: p?.area ?? view.areas[0]!,
  position: p ? String(p.position) : "",
  purpose: Object.fromEntries(view.languages.map((l) => [l, p?.purpose[l] ?? ""])),
  ...providerPrivacyDraft(p),
  ...subProcessorDraft(p),
});

/** What the API takes, from the dialog's values. */
function bodyOf(f: Form) {
  const text = (v: string) => v.trim() || null;
  return {
    name: f.name,
    legalName: f.legalName,
    address: text(f.address),
    country: text(f.country),
    area: f.area,
    ...(f.position.trim() ? { position: Number(f.position) } : {}),
    purpose: Object.fromEntries(Object.entries(f.purpose).map(([l, v]) => [l, v.trim() || null])),
    transfer: f.transfer,
    retentionDays: f.retentionDays.trim() ? Number(f.retentionDays) : null,
    noTraining: f.noTraining,
    privacyUrl: text(f.privacyUrl),
    inPrivacy: f.inPrivacy,
    active: f.active,
    dpaSubProcessor: f.dpaSubProcessor,
    dpaService: text(f.dpaService),
    dpaLocation: text(f.dpaLocation),
    dpaWhen: text(f.dpaWhen),
    dpaSince: text(f.dpaSince),
    note: text(f.note),
  };
}

/** The provider's fields in the dialog, with the purpose per language and DeepL's translation of it. */
function ProviderForm({ view, f, setF }: { view: View; f: Form; setF: Dispatch<SetStateAction<Form>> }) {
  const [translating, setTranslating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const others = view.languages.filter((l) => l !== "en");

  async function translate() {
    setProblem(null);
    setTranslating(true);
    try {
      const r = await api<{ purpose: Record<string, string>; failed: { language: string }[] }>("/providers/translate", {
        text: f.purpose.en ?? "",
      });
      setF((x) => ({ ...x, purpose: { ...x.purpose, ...r.purpose } }));
      if (r.failed.length)
        setProblem(
          t("providerRegister.translateFailed", {
            languages: r.failed.map((x) => x.language.toUpperCase()).join(", "),
          }),
        );
    } catch (err) {
      setProblem(errorText(err instanceof ApiError ? err.code : "error"));
    } finally {
      setTranslating(false);
    }
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>
          {t("providerRegister.fields.name")}
          <input
            className={field}
            required
            maxLength={120}
            value={f.name}
            onChange={(e) => set("name", e.target.value)}
          />
          <span className={hint}>{t("providerRegister.hints.name")}</span>
        </label>
        <label className={label}>
          {t("providerRegister.fields.legalName")}
          <input
            className={field}
            required
            maxLength={200}
            value={f.legalName}
            onChange={(e) => set("legalName", e.target.value)}
          />
          <span className={hint}>{t("providerRegister.hints.legalName")}</span>
        </label>
        <label className={`${label} sm:col-span-2`}>
          {t("providerRegister.fields.address")}
          <input className={field} maxLength={300} value={f.address} onChange={(e) => set("address", e.target.value)} />
        </label>
        <label className={label}>
          {t("providerRegister.fields.area")}
          <select className={field} value={f.area} onChange={(e) => set("area", e.target.value)}>
            {view.areas.map((a) => (
              <option key={a} value={a}>
                {areaLabel(a)}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          {t("providerRegister.fields.position")}
          <input
            className={field}
            type="number"
            min={0}
            max={9999}
            step={1}
            value={f.position}
            onChange={(e) => set("position", e.target.value)}
          />
          <span className={hint}>{t("providerRegister.hints.position")}</span>
        </label>
        <label className={label}>
          {t("providerRegister.fields.country")}
          <input
            className={field}
            maxLength={2}
            pattern="[A-Za-z]{2}"
            value={f.country}
            onChange={(e) => set("country", e.target.value.toUpperCase())}
          />
          <span className={hint}>{t("providerRegister.hints.country")}</span>
        </label>
        <label className={label}>
          {t("providerRegister.fields.transfer")}
          <select className={field} value={f.transfer} onChange={(e) => set("transfer", e.target.value)}>
            {view.transfers.map((x) => (
              <option key={x} value={x}>
                {transferLabel(x)}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          {t("providerRegister.fields.retentionDays")}
          <input
            className={field}
            type="number"
            min={0}
            max={36500}
            step={1}
            value={f.retentionDays}
            onChange={(e) => set("retentionDays", e.target.value)}
          />
          <span className={hint}>{t("providerRegister.hints.retentionDays")}</span>
        </label>
        <label className={label}>
          {t("providerRegister.fields.privacyUrl")}
          <input
            className={field}
            type="url"
            maxLength={500}
            pattern="https://.+"
            placeholder="https://"
            value={f.privacyUrl}
            onChange={(e) => set("privacyUrl", e.target.value)}
          />
        </label>
      </div>

      <fieldset className="grid gap-2">
        <legend className="mb-1 font-medium">{t("providerRegister.fields.purpose")}</legend>
        <label className={label}>
          {t("providerRegister.languages.en")}
          <textarea
            className={field}
            required
            maxLength={500}
            rows={2}
            value={f.purpose.en ?? ""}
            onChange={(e) => set("purpose", { ...f.purpose, en: e.target.value })}
          />
          <span className={hint}>{t("providerRegister.hints.purpose")}</span>
        </label>
        <div>
          <button
            type="button"
            className={quiet}
            disabled={!view.deepl || translating || !(f.purpose.en ?? "").trim()}
            onClick={() => void translate()}
          >
            {translating ? t("providerRegister.translating") : t("providerRegister.translate")}
          </button>
          {!view.deepl && <span className={`${hint} ml-2`}>{t("providerRegister.noDeepl")}</span>}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {others.map((l) => (
            <label key={l} className={label}>
              {t(`providerRegister.languages.${l}` as MessageKey)}
              <textarea
                className={field}
                maxLength={500}
                rows={2}
                value={f.purpose[l] ?? ""}
                onChange={(e) => set("purpose", { ...f.purpose, [l]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <Alert text={problem} />
      </fieldset>

      <Flags f={f} set={set} />

      <InternalFields f={f} set={set} />
    </div>
  );
}
