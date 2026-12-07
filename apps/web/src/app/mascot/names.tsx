"use client";

/** The overview tab's folds: the figure's names and its About texts, each changed in place or in a pop-up. */
import { FormDialog, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { field, quiet } from "@/components/shell";
import { api } from "@/lib/api";
import { locale, t } from "@/lib/i18n";
import { TextsPerLanguage } from "@/components/texts-per-language";
import { languageList } from "@/lib/texts-per-language";
import { otherName, translate, type Act, type View } from "./model";

/** The figure's name and spoken name on one line; changed in a pop-up. */
export function Names({ view, admin, reload }: { view: View; admin: boolean; reload: () => Promise<unknown> }) {
  const m = view.mascot;
  const edit = useDialog();
  return (
    <>
      <Fold
        card
        title={t("mascot.names")}
        tone={m ? "default" : "warn"}
        meta={m ? `${m.name} / ${m.spokenName}` : t("mascot.namesFirst")}
        aside={
          admin && (
            <button type="button" className={quiet} onClick={() => edit.show()}>
              {t("ui.edit")}
            </button>
          )
        }
      />
      <FormDialog
        {...edit.props}
        title={t("mascot.names")}
        description={!m ? t("mascot.namesFirst") : undefined}
        submitLabel={t("mascot.save")}
        onSubmit={async (f) => {
          await api("/mascot", undefined, "PUT", {
            name: String(f.get("name") ?? "").trim(),
            spokenName: String(f.get("spokenName") ?? "").trim(),
          });
          await reload();
        }}
      >
        {(["name", "spokenName"] as const).map((k) => (
          <label key={k} className="grid gap-1">
            <span className="font-medium">{t(`mascot.${k}`)}</span>
            <input className={field} name={k} defaultValue={m?.[k] ?? ""} maxLength={60} required />
            <span className="text-xs text-slate-500">{t(`mascot.${k}Hint`)}</span>
          </label>
        ))}
      </FormDialog>
    </>
  );
}

/** What the learning assistant says about the figure, per language; folded to the languages it has. */
export function About({ view, admin, busy, act }: { view: View; admin: boolean; busy: boolean; act: Act }) {
  const about = view.live?.persona?.about ?? {};
  const filled = Object.entries(about)
    .filter(([, v]) => v.trim())
    .map(([k]) => k);
  return (
    <Fold
      card
      id="about"
      title={t("mascot.about")}
      meta={filled.length ? t("mascot.aboutFilled", { languages: filled.join(", ") }) : t("mascot.aboutEmpty")}
    >
      <p className="text-slate-500">{t("mascot.aboutHint")}</p>
      <TextsPerLanguage
        languages={languageList(view.registry.languages, about, otherName)}
        texts={about}
        origin={view.live?.persona?.origin}
        preferred={locale}
        max={view.limits.about}
        multiline
        readOnly={!admin}
        deepl={view.deepl}
        busy={busy}
        translate={translate("about")}
        hint={t("mascot.aboutRules")}
        saveLabel={t("mascot.save")}
        save={(texts, origin) => void act(() => api("/mascot/persona", undefined, "PUT", { about: texts, origin }))}
      />
    </Fold>
  );
}
