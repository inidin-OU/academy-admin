"use client";

/** The parts of a provider's form: the vendor and its key, loading the models, the models, efforts and prices, name and budget, the buttons. */
import { Alert, button, field, quiet } from "@/components/shell";
import {
  AI_VENDORS,
  EFFORTS,
  isText,
  MODEL_ROLES,
  PLATFORM_EFFORT,
  roleKind,
  sentEffort,
  vendorOffers,
  type AiVendor,
  type Effort,
  type ModelRole,
} from "@/lib/ai";
import { t } from "@/lib/i18n";
import { effortName } from "./price-context";
import { roleName, tk, vendorName } from "./common";
import { Labelled, PRICE_LABEL, PRICE_STEP, RoleModel, VoicePicker } from "./model-fields";
import { ListPriceNote } from "./prices";
import { priceOf } from "./provider-bodies";
import type { ProviderActions, ProviderFields, ProviderFormProps } from "./use-provider-form";

/** The vendor (a new provider), its address and key. */
export function ProviderAccess({ f, a }: { f: ProviderFields; a: ProviderActions }) {
  const {
    editing,
    vendor,
    setVendor,
    apiKey,
    setApiKey,
    endpoint,
    setEndpoint,
    setName,
    nameTouched,
    own,
    azure,
    eleven,
  } = f;
  const { reset } = a;
  return (
    <>
      {!editing && (
        <Labelled label={t("ai.providers.vendor")}>
          <select
            className={field}
            value={vendor}
            onChange={(e) => {
              const v = e.target.value as AiVendor;
              setVendor(v);
              if (!nameTouched) setName(vendorName(v));
              reset();
            }}
          >
            {AI_VENDORS.map((v) => (
              <option key={v} value={v}>
                {vendorName(v)}
              </option>
            ))}
          </select>
        </Labelled>
      )}
      {(own || azure || eleven) && (
        <Labelled
          label={t(eleven ? "ai.providers.elevenEndpoint" : "ai.providers.endpoint")}
          hint={t(
            azure
              ? "ai.providers.azureEndpointHint"
              : eleven
                ? "ai.providers.elevenEndpointHint"
                : "ai.providers.endpointHint",
          )}
        >
          <input
            className={field}
            type="url"
            required={!eleven}
            placeholder={
              azure
                ? "https://westeurope.api.cognitive.microsoft.com"
                : eleven
                  ? "https://api.eu.residency.elevenlabs.io"
                  : "https://llm.example.com"
            }
            value={endpoint}
            onChange={(e) => {
              setEndpoint(e.target.value);
              reset();
            }}
          />
        </Labelled>
      )}
      <Labelled
        label={editing ? t("ai.providers.newKey") : own ? t("ai.providers.keyOptional") : t("ai.providers.apiKey")}
        hint={
          editing ? t("ai.providers.newKeyHint") : own ? t("ai.providers.ownKeyHint") : t("ai.providers.apiKeyHint")
        }
      >
        <input
          className={field}
          type="password"
          autoComplete="off"
          spellCheck={false}
          required={!editing && !own}
          minLength={8}
          maxLength={500}
          value={apiKey}
          onChange={(e) => {
            setApiKey(e.target.value);
            reset();
          }}
        />
      </Labelled>
    </>
  );
}

/** Loading the models the key reaches, and how many were found. */
export function ModelLoad({ f, a }: { f: ProviderFields; a: ProviderActions }) {
  const { editing, lists, canLoad } = f;
  const { loading, loadError, busy, loadModels } = a;
  const found = lists ? Object.values(lists).reduce((n, l) => n + (l?.models.length ?? 0), 0) : 0;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={quiet}
          disabled={!canLoad || loading || busy}
          onClick={() => void loadModels()}
        >
          {loading ? t("ai.providers.loadingModels") : t("ai.providers.loadModels")}
        </button>
        {!lists && !loading && (
          <span className="text-xs text-slate-500">
            {editing ? t("ai.providers.loadStored") : t("ai.providers.loadFirst")}
          </span>
        )}
        {lists?.chat?.listed && (
          <span className="text-xs text-slate-500">{t("ai.providers.count", { count: found })}</span>
        )}
      </div>
      <Alert text={loadError} />
    </>
  );
}

/** A model per role, and the voice for speech. */
export function RoleModels({ f }: { f: ProviderFields }) {
  const { storedModel, vendor, models, setModels, storedVoice, voice, setVoice, lists, voices, speaks } = f;
  const roleNote = (r: ModelRole): string | null => {
    if (isText(r)) return null;
    if (!vendorOffers(vendor, roleKind(r))) return t("ai.providers.notOffered", { vendor: vendorName(vendor) });
    const list = lists?.[roleKind(r)];
    return list && list.listed && !list.models.length && !storedModel(r) ? t("ai.providers.noneFound") : null;
  };
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        {MODEL_ROLES.map((r) => (
          <RoleModel
            key={`${r}-${lists ? "loaded" : "stored"}`}
            role={r}
            value={models[r] ?? ""}
            onChange={(v) => setModels((all) => ({ ...all, [r]: v }))}
            list={lists?.[roleKind(r)]}
            loaded={Boolean(lists)}
            stored={storedModel(r)}
            unavailable={roleNote(r)}
          />
        ))}
        {speaks && (
          <VoicePicker
            key={`voice-${voices ? "loaded" : "stored"}`}
            value={voice}
            onChange={setVoice}
            list={voices}
            stored={storedVoice}
            vendor={vendor}
            model={models.speech ?? ""}
          />
        )}
      </div>
    </>
  );
}

/** How hard each chosen text model thinks (portal ADR 0416). */
export function EffortFields({ f }: { f: ProviderFields }) {
  const { vendor, efforts, setEfforts, thinks, textChosen } = f;
  return (
    <>
      {textChosen.length > 0 && (
        <div className="space-y-2">
          <p className="font-medium">{t("ai.effort.label")}</p>
          <p className="text-xs text-slate-500">{t("ai.effort.hint")}</p>
          {thinks ? (
            <div className="grid gap-3 sm:grid-cols-3">
              {textChosen.map((r) => (
                <Labelled key={r} label={t("ai.effort.modelLabel", { role: roleName(r) })}>
                  <select
                    className={field}
                    value={efforts[r] ?? ""}
                    onChange={(e) => setEfforts((all) => ({ ...all, [r]: e.target.value as Effort | "" }))}
                  >
                    <option value="">{t("ai.effort.default", { level: effortName(PLATFORM_EFFORT) })}</option>
                    {EFFORTS.map((e) => (
                      <option key={e} value={e}>
                        {effortName(e)}
                        {sentEffort(vendor, e) !== e
                          ? ` (${t("ai.effort.sentAs", { level: effortName(sentEffort(vendor, e)) })})`
                          : ""}
                      </option>
                    ))}
                  </select>
                </Labelled>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500">{t("ai.effort.notUsed", { vendor: vendorName(vendor) })}</p>
          )}
        </div>
      )}
    </>
  );
}

/** The chosen models' prices (portal ADR 0418). */
export function PriceFields({ f }: { f: ProviderFields }) {
  const { prices, setPrices, chosen, models } = f;
  return (
    <>
      {chosen.length > 0 && (
        <details className="rounded-lg border border-slate-200 px-3 py-2">
          <summary className="cursor-pointer font-medium">{t("ai.providers.prices")}</summary>
          <p className="mt-2 text-xs text-slate-500">{t("ai.providers.pricesHint")}</p>
          {chosen.some(isText) && <p className="mt-1 text-xs text-slate-500">{t("ai.providers.cacheHint")}</p>}
          <div className="mt-3 space-y-3">
            {chosen.map((r) => (
              <div key={r} className="grid gap-3 sm:grid-cols-2">
                <Labelled label={tk(`ai.providers.${PRICE_LABEL[r]}`, { role: roleName(r) })}>
                  <input
                    className={field}
                    type="number"
                    min={0}
                    step={PRICE_STEP}
                    inputMode="decimal"
                    value={prices[r]?.input ?? ""}
                    onChange={(e) =>
                      setPrices((all) => ({
                        ...all,
                        [r]: { ...all[r], input: e.target.value, output: all[r]?.output ?? "" },
                      }))
                    }
                  />
                </Labelled>
                {isText(r) && (
                  <Labelled label={t("ai.providers.outputPrice", { role: roleName(r) })}>
                    <input
                      className={field}
                      type="number"
                      min={0}
                      step={PRICE_STEP}
                      inputMode="decimal"
                      value={prices[r]?.output ?? ""}
                      onChange={(e) =>
                        setPrices((all) => ({
                          ...all,
                          [r]: { ...all[r], input: all[r]?.input ?? "", output: e.target.value },
                        }))
                      }
                    />
                  </Labelled>
                )}
                {isText(r) &&
                  (["cacheRead", "cacheWrite"] as const).map((k) => (
                    <Labelled
                      key={k}
                      label={t(k === "cacheRead" ? "ai.providers.cacheReadPrice" : "ai.providers.cacheWritePrice", {
                        role: roleName(r),
                      })}
                    >
                      <input
                        className={field}
                        type="number"
                        min={0}
                        step={PRICE_STEP}
                        inputMode="decimal"
                        value={prices[r]?.[k] ?? ""}
                        onChange={(e) =>
                          setPrices((all) => ({
                            ...all,
                            [r]: {
                              input: all[r]?.input ?? "",
                              output: all[r]?.output ?? "",
                              ...all[r],
                              [k]: e.target.value,
                            },
                          }))
                        }
                      />
                    </Labelled>
                  ))}
                {isText(r) && (
                  <div className="sm:col-span-2">
                    <ListPriceNote
                      model={models[r]?.trim() ?? ""}
                      input={priceOf(prices, r).input}
                      output={priceOf(prices, r).output}
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </details>
      )}
    </>
  );
}

/** The models, efforts and prices, once the models are loaded or the provider is stored. */
export function ModelsFieldset({ f }: { f: ProviderFields }) {
  const { editing, lists, dropped } = f;
  const showModels = editing || Boolean(lists);
  return (
    <>
      {showModels && (
        <fieldset className="space-y-3">
          <legend className="font-medium">{t("ai.providers.modelsLegend")}</legend>
          <p className="text-xs text-slate-500">{t("ai.providers.modelsHint")}</p>
          <RoleModels f={f} />
          {dropped && <p className="text-xs text-amber-800">{t("ai.providers.dropNote")}</p>}
          <EffortFields f={f} />
          <PriceFields f={f} />
        </fieldset>
      )}
    </>
  );
}

/** The provider's name and monthly budget. */
export function NameAndBudget({ f }: { f: ProviderFields }) {
  const { editing, name, setName, setNameTouched, budget, setBudget } = f;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled label={t("ai.providers.name")} hint={t("ai.providers.nameHint")}>
          <input
            className={field}
            required={editing}
            maxLength={80}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setNameTouched(true);
            }}
          />
        </Labelled>
        <Labelled label={t("ai.providers.budget")} hint={t("ai.providers.budgetHint")}>
          <input
            className={field}
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
          />
        </Labelled>
      </div>
    </>
  );
}

/** Save or create, cancel, and what is still missing. */
export function FormButtons({ f, a, p }: { f: ProviderFields; a: ProviderActions; p: ProviderFormProps }) {
  const { editing, lists, chosen } = f;
  const { busy } = a;
  const { onDone } = p;
  const showModels = editing || Boolean(lists);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={button} disabled={busy || !showModels || !chosen.length}>
          {busy ? t("ai.providers.checkingModels") : editing ? t("ai.save") : t("ai.providers.create")}
        </button>
        <button type="button" className={quiet} disabled={busy} onClick={() => onDone(false)}>
          {t("ai.cancel")}
        </button>
        {showModels && !chosen.length && <span className="text-xs text-slate-500">{t("ai.providers.atLeastOne")}</span>}
      </div>
    </>
  );
}
