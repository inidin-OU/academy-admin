"use client";

/** The languages tab: the course's translations. */
import { useCallback } from "react";
import { card, quiet } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { euro, type KitAct as Act } from "@/lib/kits";
import { useTabData, type Translations } from "./model";

/** The course in other languages: how far each is, and a translation within the course's budget. */
export function LanguagesTab({
  topicId,
  write,
  busy,
  act,
}: {
  topicId: string;
  write: boolean;
  busy: boolean;
  act: Act;
}) {
  const { data: tr, run } = useTabData(
    useCallback(() => api<Translations>(`/kits/${topicId}/translations`), [topicId]),
    act,
  );
  if (!tr) return null;
  return (
    <>
      <p className="text-sm text-slate-600">
        {t(
          tr.via === "model"
            ? "kits.languages.viaModel"
            : tr.deepl
              ? "kits.languages.viaDeepl"
              : "kits.languages.noDeepl",
          { count: tr.translatable },
        )}
      </p>
      <table className={`${card} w-full text-left text-sm`}>
        <thead className="text-xs uppercase text-slate-500">
          <tr>
            {(["language", "blocks", "texts", "estimate", ""] as const).map((c) => (
              <th key={c} className="px-3 py-1.5">
                {c && t(`kits.languages.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {tr.languages.map((l) => (
            <tr key={l.language} className="border-t border-slate-100">
              <td className="px-3 py-1.5 font-medium">{l.language}</td>
              <td className="px-3 py-1.5">{t("kits.languages.blockStates", l.blocks)}</td>
              <td className="px-3 py-1.5">{t("kits.languages.textStates", l.texts)}</td>
              <td className="px-3 py-1.5 tabular-nums">{euro(l.estimate.eur)}</td>
              <td className="px-3 py-1.5">
                {l.running
                  ? t("kits.languages.running")
                  : write &&
                    (tr.deepl || tr.via === "model") &&
                    tr.translatable > 0 && (
                      <button
                        type="button"
                        className={quiet}
                        disabled={busy}
                        onClick={() =>
                          run(() =>
                            api(`/kits/${topicId}/translations`, {
                              language: l.language,
                              costCap: Math.min(50, Math.max(1, Math.ceil(l.estimate.eur * 2))),
                            }),
                          )
                        }
                      >
                        {t("kits.languages.translate")}
                      </button>
                    )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
