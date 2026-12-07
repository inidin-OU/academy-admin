"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert, card, field, Shell, Title, useMay, useData, when } from "@/components/shell";
import { FormDialog, useDialog } from "@/components/dialog";
import { Chips, ListToolbar, matches } from "@/components/parts";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { KIT_LANGUAGES, LAB_LANGUAGES } from "@/lib/kits";

interface Topic {
  id: string;
  key: string;
  title: string;
  language: string;
  labLanguage: string | null;
  runtimeVersion: string | null;
  targetLanguage: string | null;
  cefr: string | null;
  competencies: number;
  blocks: number;
  approvedBlocks: number;
  archivedAt: string | null;
  updatedAt: string;
}
const load = () => api<{ topics: Topic[] }>("/kits").then((r) => r.topics);
const optional = (v: FormDataEntryValue | null) => String(v ?? "").trim() || null;

/**
 * The platform's topic kits: the shared, checked blocks of the project courses, one row each with a
 * search and the active or archived ones, and a new one in a dialog.
 */
export default function KitsPage() {
  return (
    <Shell>
      <KitsBody />
    </Shell>
  );
}

function KitsBody() {
  const router = useRouter();
  const { data, error } = useData(load);
  const write = useMay("kits");
  const [archive, setArchive] = useState(false);
  const [q, setQ] = useState("");
  const making = useDialog();

  async function create(f: FormData) {
    const target = optional(f.get("targetLanguage"));
    const made = await api<{ topic: { id: string } }>("/kits", {
      key: String(f.get("key")).trim(),
      title: String(f.get("title")).trim(),
      description: String(f.get("description") ?? "").trim(),
      language: String(f.get("language")),
      labLanguage: optional(f.get("labLanguage")),
      runtimeVersion: optional(f.get("runtimeVersion")),
      targetLanguage: target,
      cefr: target ? String(f.get("cefr") || "A1") : null,
    });
    router.push(`/kits/${made.topic.id}`);
  }

  const away = data?.filter((x) => x.archivedAt).length ?? 0;
  const shown = data?.filter((x) => !!x.archivedAt === (archive && away > 0) && matches(q, x.title, x.key)) ?? [];
  return (
    <>
      <Title title={t("kits.title")} intro={t("kits.intro")} />
      <Alert text={error} />
      <ListToolbar
        search={{ value: q, onChange: setQ }}
        count={q ? shown.length : undefined}
        filters={
          away > 0 && (
            <Chips
              value={archive ? "archived" : "active"}
              onChange={(k) => setArchive(k === "archived")}
              label={t("kits.which")}
              options={[
                { key: "active", label: t("kits.active") },
                { key: "archived", label: t("kits.archived"), count: away },
              ]}
            />
          )
        }
        add={write && { label: t("kits.new"), onClick: () => making.show() }}
      />
      {data && shown.length === 0 && <p className="text-sm text-slate-500">{t("kits.none")}</p>}
      {shown.length > 0 && (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-slate-500">
              <tr>
                {(["topic", "runtime", "competencies", "blocks", "approved", "updated"] as const).map((c) => (
                  <th key={c} className="px-4 py-2">
                    {t(`kits.columns.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((x) => (
                <tr key={x.id} className="border-t border-slate-100">
                  <td className="px-4 py-2">
                    <Link className="font-medium underline" href={`/kits/${x.id}`}>
                      {x.title}
                    </Link>
                    <div className="text-xs text-slate-500">
                      {x.key} · {x.language}
                    </div>
                  </td>
                  <td className="px-4 py-2">
                    {[x.labLanguage, x.runtimeVersion, x.targetLanguage && `${x.targetLanguage} ${x.cefr ?? ""}`.trim()]
                      .filter(Boolean)
                      .join(" ") || "—"}
                  </td>
                  <td className="px-4 py-2 tabular-nums">{x.competencies}</td>
                  <td className="px-4 py-2 tabular-nums">{x.blocks}</td>
                  <td className="px-4 py-2 tabular-nums">{x.approvedBlocks}</td>
                  <td className="px-4 py-2 text-slate-500">{when(x.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {write && (
        <FormDialog {...making.props} title={t("kits.new")} size="lg" submitLabel={t("kits.create")} onSubmit={create}>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="grid gap-1">
              {t("kits.fields.title")}
              <input className={field} name="title" required minLength={2} maxLength={120} />
            </label>
            <label className="grid gap-1">
              {t("kits.fields.key")}
              <input
                className={field}
                name="key"
                required
                pattern="[a-z0-9][a-z0-9-]{0,59}"
                title={t("kits.fields.keyHint")}
              />
            </label>
            <label className="grid gap-1">
              {t("kits.fields.language")}
              <select className={field} name="language" defaultValue="de">
                {KIT_LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              {t("kits.fields.labLanguage")}
              <select className={field} name="labLanguage" defaultValue="">
                <option value="">{t("kits.fields.noLab")}</option>
                {LAB_LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              {t("kits.fields.runtime")}
              <input className={field} name="runtimeVersion" pattern="\d{1,3}(\.\d{1,3}){0,2}" placeholder="8.4" />
            </label>
            <label className="grid gap-1">
              {t("kits.fields.targetLanguage")}
              <input
                className={field}
                name="targetLanguage"
                pattern="[a-z]{2}(-[A-Z]{2})?"
                placeholder="es"
                title={t("kits.fields.targetLanguageHint")}
              />
            </label>
            <label className="grid gap-1">
              {t("kits.fields.cefr")}
              <select className={field} name="cefr" defaultValue="A1">
                {["A1", "A2", "B1", "B2", "C1", "C2"].map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 sm:col-span-2">
              {t("kits.fields.description")}
              <input className={field} name="description" maxLength={2000} />
            </label>
          </div>
        </FormDialog>
      )}
    </>
  );
}
