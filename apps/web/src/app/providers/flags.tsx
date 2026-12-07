"use client";

/**
 * The provider dialog's switches, its Annex 3 part and the internal fields: plain fields apart from the
 * dialog's state.
 */
import { field } from "@/components/shell";
import { t } from "@/lib/i18n";
import { box, hint, label, type Form, type SetField } from "./model";

/** What the provider does with the data and where it is listed, with the Annex 3 fields for a sub-processor. */
export function Flags({ f, set }: { f: Form; set: SetField }) {
  return (
    <>
      <div className="grid gap-2">
        <label className={box}>
          <input
            type="checkbox"
            className="mt-1"
            checked={f.noTraining}
            onChange={(e) => set("noTraining", e.target.checked)}
          />
          <span>{t("providerRegister.fields.noTraining")}</span>
        </label>
        <label className={box}>
          <input
            type="checkbox"
            className="mt-1"
            checked={f.inPrivacy}
            onChange={(e) => set("inPrivacy", e.target.checked)}
          />
          <span>{t("providerRegister.fields.inPrivacy")}</span>
        </label>
        <label className={box}>
          <input
            type="checkbox"
            className="mt-1"
            checked={f.active}
            onChange={(e) => set("active", e.target.checked)}
          />
          <span>
            {t("providerRegister.fields.active")}
            <span className={`block ${hint}`}>{t("providerRegister.hints.active")}</span>
          </span>
        </label>
        <label className={box}>
          <input
            type="checkbox"
            className="mt-1"
            checked={f.dpaSubProcessor}
            onChange={(e) => set("dpaSubProcessor", e.target.checked)}
          />
          <span>
            {t("providerRegister.fields.dpaSubProcessor")}
            <span className={`block ${hint}`}>{t("providerRegister.hints.dpaSubProcessor")}</span>
          </span>
        </label>
      </div>

      {f.dpaSubProcessor && (
        <fieldset className="grid gap-3 rounded-xl border border-slate-200 px-3 py-3 sm:grid-cols-2">
          <legend className="px-1 font-medium">{t("providerRegister.annex3Title")}</legend>
          <label className={label}>
            {t("providerRegister.fields.dpaService")}
            <input
              className={field}
              required
              maxLength={300}
              value={f.dpaService}
              onChange={(e) => set("dpaService", e.target.value)}
            />
          </label>
          <label className={label}>
            {t("providerRegister.fields.dpaLocation")}
            <input
              className={field}
              required
              maxLength={300}
              value={f.dpaLocation}
              onChange={(e) => set("dpaLocation", e.target.value)}
            />
          </label>
          <label className={label}>
            {t("providerRegister.fields.dpaWhen")}
            <input
              className={field}
              maxLength={300}
              value={f.dpaWhen}
              onChange={(e) => set("dpaWhen", e.target.value)}
            />
            <span className={hint}>{t("providerRegister.hints.dpaWhen")}</span>
          </label>
          <p className={`${hint} sm:col-span-2`}>{t("providerRegister.hints.annex3")}</p>
        </fieldset>
      )}
    </>
  );
}

/** The fields only the register keeps: since when the contract runs, and a note. */
export function InternalFields({ f, set }: { f: Form; set: SetField }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className={label}>
        {t("providerRegister.fields.dpaSince")}
        <input className={field} type="date" value={f.dpaSince} onChange={(e) => set("dpaSince", e.target.value)} />
        <span className={hint}>{t("providerRegister.hints.internal")}</span>
      </label>
      <label className={`${label} sm:col-span-2`}>
        {t("providerRegister.fields.note")}
        <textarea
          className={field}
          maxLength={1000}
          rows={2}
          value={f.note}
          onChange={(e) => set("note", e.target.value)}
        />
        <span className={hint}>{t("providerRegister.hints.internal")}</span>
      </label>
    </div>
  );
}
