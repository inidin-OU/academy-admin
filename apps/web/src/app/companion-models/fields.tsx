"use client";

/** The model dialog's file and details parts: long runs of fields, kept apart from the dialog that holds the values. */
import { field } from "@/components/shell";
import { t, type MessageKey } from "@/lib/i18n";
import { CAPABILITIES, hint, label, type Form, type SetField, type TextField } from "./model";

/** The file the portal fetches: its name, size, SHA-256 and source, with a warning once one of them changed. */
export function FileFields({ f, text, fileChanged }: { f: Form; text: TextField; fileChanged: boolean }) {
  return (
    <fieldset className="grid gap-3 rounded-xl border border-slate-200 px-3 py-3 sm:grid-cols-2">
      <legend className="px-1 font-medium">{t("companionModels.fileTitle")}</legend>
      <p className={`${hint} sm:col-span-2`}>{t("companionModels.hints.file")}</p>
      {text(
        "fileName",
        {
          maxLength: 170,
          pattern: `[A-Za-z0-9][A-Za-z0-9._\\-]{0,159}\\.${f.format === "litertlm" ? "litertlm" : "gguf"}`,
          className: `${field} font-mono`,
        },
        true,
        "companionModels.hints.fileName",
      )}
      {text(
        "sizeBytes",
        { type: "number", min: 1, max: 20000000000, step: 1 },
        false,
        "companionModels.hints.sizeBytes",
      )}
      {text(
        "sha256",
        {
          maxLength: 64,
          minLength: 64,
          pattern: "[0-9a-fA-F]{64}",
          className: `${field} font-mono`,
          spellCheck: false,
        },
        false,
        "companionModels.hints.sha256",
      )}
      {text(
        "sourceUrl",
        {
          type: "url",
          maxLength: 1000,
          pattern: "https://.+",
          placeholder: "https://",
          className: `${field} font-mono`,
        },
        true,
        "companionModels.hints.sourceUrl",
      )}
      {fileChanged && <p className="text-xs text-amber-800 sm:col-span-2">{t("companionModels.hints.fileChanged")}</p>}
    </fieldset>
  );
}

/** The optional details the app shows about a model: version, size of the model, languages, what it can do. */
export function DetailsFields({ f, set }: { f: Form; set: SetField }) {
  return (
    <fieldset className="grid gap-3 rounded-xl border border-slate-200 px-3 py-3 sm:grid-cols-2">
      <legend className="px-1 font-medium">{t("companionModels.detailsTitle")}</legend>
      <p className={`${hint} sm:col-span-2`}>{t("companionModels.hints.details")}</p>
      <label className={label}>
        {t("companionModels.fields.version")}
        <input
          className={field}
          maxLength={40}
          pattern="[A-Za-z0-9][A-Za-z0-9._+\-]{0,39}"
          value={f.version}
          onChange={(e) => set("version", e.target.value)}
        />
        <span className={hint}>{t("companionModels.hints.version")}</span>
      </label>
      <label className={label}>
        {t("companionModels.fields.releasedOn")}
        <input className={field} type="date" value={f.releasedOn} onChange={(e) => set("releasedOn", e.target.value)} />
      </label>
      <label className={label}>
        {t("companionModels.fields.parameterCount")}
        <input
          className={field}
          inputMode="numeric"
          value={f.parameterCount}
          onChange={(e) => set("parameterCount", e.target.value)}
        />
        <span className={hint}>{t("companionModels.hints.parameterCount")}</span>
      </label>
      <label className={label}>
        {t("companionModels.fields.quantization")}
        <input
          className={`${field} font-mono`}
          maxLength={30}
          pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{0,29}"
          value={f.quantization}
          onChange={(e) => set("quantization", e.target.value)}
        />
        <span className={hint}>{t("companionModels.hints.quantization")}</span>
      </label>
      <label className={label}>
        {t("companionModels.fields.contextTokens")}
        <input
          className={field}
          inputMode="numeric"
          value={f.contextTokens}
          onChange={(e) => set("contextTokens", e.target.value)}
        />
        <span className={hint}>{t("companionModels.hints.contextTokens")}</span>
      </label>
      <label className={label}>
        {t("companionModels.fields.languages")}
        <input
          className={`${field} font-mono`}
          value={f.languages}
          onChange={(e) => set("languages", e.target.value)}
          placeholder="de, en, fr"
        />
        <span className={hint}>{t("companionModels.hints.languages")}</span>
      </label>
      <div className={`${label} sm:col-span-2`}>
        <span>{t("companionModels.fields.capabilities")}</span>
        <div className="flex flex-wrap gap-3">
          {CAPABILITIES.map((c) => (
            <label key={c} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={f.capabilities.includes(c)}
                onChange={(e) =>
                  set("capabilities", e.target.checked ? [...f.capabilities, c] : f.capabilities.filter((x) => x !== c))
                }
              />
              {t(`companionModels.capabilities.${c}` as MessageKey)}
            </label>
          ))}
        </div>
        <span className={hint}>{t("companionModels.hints.capabilities")}</span>
      </div>
      <label className={`${label} sm:col-span-2`}>
        {t("companionModels.fields.summaryDe")}
        <textarea
          className={field}
          rows={2}
          maxLength={400}
          value={f.summaryDe}
          onChange={(e) => set("summaryDe", e.target.value)}
        />
      </label>
      <label className={`${label} sm:col-span-2`}>
        {t("companionModels.fields.summaryEn")}
        <textarea
          className={field}
          rows={2}
          maxLength={400}
          value={f.summaryEn}
          onChange={(e) => set("summaryEn", e.target.value)}
        />
        <span className={hint}>{t("companionModels.hints.summary")}</span>
      </label>
    </fieldset>
  );
}
