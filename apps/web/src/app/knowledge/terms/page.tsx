"use client";

import { useCallback, useState } from "react";
import { Alert, card, field, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { ListToolbar, matches } from "@/components/parts";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { API_LANGUAGES, DOMAINS, TERM_KINDS } from "@/lib/knowledge";

interface Term {
  id: string;
  domain: string;
  language: string;
  term: string;
  rendering: string;
  kind: string;
  fixed: boolean;
  updatedAt: string;
}

const domainName = (d: string) =>
  (DOMAINS as readonly string[]).includes(d) ? t(`knowledge.domains.${d}` as MessageKey) : d;

/** How courses write each technical term, per field and language. */
export default function TermsPage() {
  return (
    <Shell>
      <TermsBody />
    </Shell>
  );
}

function TermsBody() {
  const [domain, setDomain] = useState("");
  const [language, setLanguage] = useState("");
  const [q, setQ] = useState("");
  const load = useCallback(() => {
    const params = new URLSearchParams({ ...(domain ? { domain } : {}), ...(language ? { language } : {}) }).toString();
    return api<{ terms: Term[] }>(`/commons/terms${params ? `?${params}` : ""}`).then((r) => r.terms);
  }, [domain, language]);
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("commons");
  const edit = useDialog<Term>();
  const ask = useConfirm();
  const shown = data?.filter((x) => matches(q, x.term, x.rendering));
  const term = edit.value;

  const cell = "px-3 py-1.5 align-top";
  return (
    <>
      <Title title={t("knowledge.glossary.title")} intro={t("knowledge.glossary.intro")} />
      <Alert text={error} />
      <ListToolbar
        search={{ value: q, onChange: setQ, placeholder: t("knowledge.glossary.search") }}
        count={shown?.length}
        filters={
          <>
            <label className="flex items-center gap-2 text-sm">
              {t("knowledge.glossary.field")}
              <select className={field} value={domain} onChange={(e) => setDomain(e.target.value)}>
                <option value="">{t("knowledge.glossary.allFields")}</option>
                {DOMAINS.map((d) => (
                  <option key={d} value={d}>
                    {t(`knowledge.domains.${d}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              {t("knowledge.glossary.language")}
              <select className={field} value={language} onChange={(e) => setLanguage(e.target.value)}>
                <option value="">{t("knowledge.glossary.allLanguages")}</option>
                {API_LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </>
        }
      />
      {shown && shown.length === 0 && <p className="text-sm text-slate-500">{t("knowledge.glossary.none")}</p>}
      {shown && shown.length > 0 && (
        <div className="overflow-x-auto">
          <table className={`${card} w-full text-sm`}>
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className={cell}>{t("knowledge.glossary.field")}</th>
                <th className={cell}>{t("knowledge.glossary.language")}</th>
                <th className={cell}>{t("knowledge.glossary.term")}</th>
                <th className={cell}>{t("knowledge.glossary.rendering")}</th>
                <th className={cell}>{t("knowledge.glossary.kind")}</th>
                <th className={cell} />
              </tr>
            </thead>
            <tbody>
              {shown.map((x) => (
                <tr key={x.id} className="border-t border-slate-100">
                  <td className={cell}>{domainName(x.domain)}</td>
                  <td className={cell}>{x.language}</td>
                  <td className={cell}>
                    {x.term}
                    {x.fixed && <span className="block text-xs text-slate-500">{t("knowledge.glossary.fixed")}</span>}
                    <span className="block text-xs text-slate-400">{when(x.updatedAt)}</span>
                  </td>
                  <td className={cell}>{x.rendering}</td>
                  <td className={cell}>
                    {(TERM_KINDS as readonly string[]).includes(x.kind)
                      ? t(`knowledge.glossary.kinds.${x.kind}` as MessageKey)
                      : x.kind}
                  </td>
                  <td className={`${cell} whitespace-nowrap`}>
                    <button type="button" className={quiet} disabled={!write || busy} onClick={() => edit.show(x)}>
                      {t("knowledge.edit")}
                    </button>{" "}
                    <button
                      type="button"
                      className={quiet}
                      disabled={!write || busy}
                      onClick={() =>
                        void (async () => {
                          if (
                            await ask.confirm({
                              title: t("knowledge.remove"),
                              body: t("knowledge.glossary.removeConfirm", { term: x.term }),
                              confirmLabel: t("knowledge.remove"),
                              danger: true,
                            })
                          )
                            void act(() => api(`/commons/terms/${x.id}`, undefined, "DELETE"));
                        })()
                      }
                    >
                      {t("knowledge.remove")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <FormDialog
        {...edit.props}
        size="sm"
        title={term ? term.term : ""}
        description={term && `${domainName(term.domain)} · ${term.language}`}
        submitLabel={t("knowledge.save")}
        onSubmit={async (f) => {
          if (!term) return;
          await api(`/commons/terms/${term.id}`, undefined, "PUT", {
            rendering: String(f.get("rendering")).trim(),
            kind: String(f.get("kind")),
          });
          await reload();
        }}
      >
        {term && (
          <>
            <label className="grid gap-1">
              {t("knowledge.glossary.rendering")}
              <input className={field} name="rendering" required maxLength={200} defaultValue={term.rendering} />
            </label>
            <label className="grid gap-1">
              {t("knowledge.glossary.kind")}
              <select className={field} name="kind" defaultValue={term.kind}>
                {TERM_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`knowledge.glossary.kinds.${k}`)}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </FormDialog>
      {ask.element}
    </>
  );
}
