"use client";

import { useState } from "react";
import { Alert, button, card, field, quiet, Shell, Title, useMay, useData } from "@/components/shell";
import { FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { DOMAINS, KINDS, LICENSES, optional, REFRESH_DAYS, TRUSTS } from "@/lib/knowledge";

interface Site {
  host: string;
  trust: string;
  license: string | null;
  group: string | null;
  note: string | null;
  fields: string[] | null;
  builtIn: boolean;
  kind: (typeof KINDS)[number] | null;
  refreshDays: number | null;
}
const load = () => api<{ sites: Site[] }>("/commons/trust").then((r) => r.sites);

/** The trusted sites the course factory ranks its sources by: own entries before the built-in list. */
export default function TrustPage() {
  return (
    <Shell>
      <TrustBody />
    </Shell>
  );
}

function TrustBody() {
  const { data, setData, error, busy, act } = useData(load);
  const write = useMay("commons");
  const [filter, setFilter] = useState("");
  // "new", or the site to change.
  const edit = useDialog<Site | "new">();
  const ask = useConfirm();
  const remove = async (host: string) => {
    if (
      await ask.confirm({
        title: t("knowledge.remove"),
        body: t("knowledge.trusted.removeConfirm", { host }),
        confirmLabel: t("knowledge.remove"),
        danger: true,
      })
    )
      void act(() => api(`/commons/trust?host=${encodeURIComponent(host)}`, undefined, "DELETE"));
  };

  if (!data)
    return (
      <>
        <Title title={t("knowledge.trusted.title")} />
        <Alert text={error} />
      </>
    );
  const q = filter.trim().toLowerCase();
  const shown = data.filter(
    // The fields by the names the table shows, not their keys.
    (s) =>
      !q ||
      [s.host, s.group, s.note, ...(s.fields ?? []).map((f) => t(`knowledge.domains.${f}` as MessageKey))].some((v) =>
        v?.toLowerCase().includes(q),
      ),
  );
  const cell = "px-3 py-1.5 align-top";
  return (
    <>
      {/* The fields rule is read with the intro's "more". */}
      <Title
        title={t("knowledge.trusted.title")}
        intro={`${t("knowledge.trusted.intro")} ${t("knowledge.trusted.fieldsRule")}`}
      />
      <Alert text={error} />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <input
          className={field}
          type="search"
          placeholder={t("knowledge.trusted.filter")}
          aria-label={t("knowledge.trusted.filter")}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <span className="text-slate-500">
          {t("knowledge.trusted.count", { shown: shown.length, total: data.length })}
        </span>
        <span className="flex-1" />
        <button type="button" className={button} disabled={!write || busy} onClick={() => edit.show("new")}>
          + {t("knowledge.trusted.add")}
        </button>
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-slate-500">{t("knowledge.trusted.none")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className={`${card} w-full text-sm`}>
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className={cell}>{t("knowledge.trusted.host")}</th>
                <th className={cell}>{t("knowledge.trusted.trust")}</th>
                <th className={cell}>{t("knowledge.trusted.license")}</th>
                <th className={cell}>{t("knowledge.trusted.fields")}</th>
                <th className={cell}>{t("knowledge.trusted.freshness")}</th>
                <th className={cell}>{t("knowledge.trusted.entry")}</th>
                <th className={cell} />
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => (
                <Row
                  key={s.host}
                  site={s}
                  write={write}
                  busy={busy}
                  cell={cell}
                  onEdit={() => edit.show(s)}
                  onRemove={() => void remove(s.host)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <FormDialog
        {...edit.props}
        size="lg"
        title={
          edit.value && edit.value !== "new"
            ? t("knowledge.trusted.editTitle", { host: edit.value.host })
            : t("knowledge.trusted.add")
        }
        submitLabel={t("knowledge.save")}
        onSubmit={async (f) => {
          const r = await api<{ sites: Site[] }>(
            "/commons/trust",
            siteBody(f, edit.value === "new" ? undefined : (edit.value ?? undefined)),
          );
          setData(r.sites);
        }}
      >
        {edit.open && <SiteForm site={edit.value === "new" ? undefined : (edit.value ?? undefined)} />}
      </FormDialog>
      {ask.element}
    </>
  );
}

function Row({
  site: s,
  write,
  busy,
  cell,
  onEdit,
  onRemove,
}: {
  site: Site;
  write: boolean;
  busy: boolean;
  cell: string;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const kind = s.kind ?? "article";
  return (
    <tr className="border-t border-slate-100">
      <td className={`${cell} font-mono text-xs`}>
        {s.host}
        {s.group && <span className="block font-sans text-slate-500">{s.group}</span>}
        {s.note && <span className="block font-sans text-slate-500">{s.note}</span>}
      </td>
      <td className={cell}>{t(`knowledge.trust.${s.trust}` as MessageKey)}</td>
      <td className={cell}>
        {s.license ? t(`knowledge.licenses.${s.license}` as MessageKey) : t("knowledge.trusted.licenseFromPage")}
      </td>
      <td className={cell}>
        {s.fields?.length
          ? s.fields.map((f) => t(`knowledge.domains.${f}` as MessageKey)).join(", ")
          : t("knowledge.allFields")}
      </td>
      <td className={`${cell} whitespace-nowrap`}>
        {t(`knowledge.kinds.${kind}`)}, {t("knowledge.trusted.every", { days: s.refreshDays ?? REFRESH_DAYS[kind] })}
      </td>
      <td className={cell}>{t(s.builtIn ? "knowledge.trusted.builtIn" : "knowledge.trusted.own")}</td>
      <td className={`${cell} whitespace-nowrap`}>
        <button type="button" className={quiet} disabled={!write || busy} onClick={onEdit}>
          {t("knowledge.edit")}
        </button>{" "}
        {!s.builtIn && (
          <button type="button" className={quiet} disabled={!write || busy} onClick={onRemove}>
            {t("knowledge.remove")}
          </button>
        )}
      </td>
    </tr>
  );
}

/** What the API takes, read from the dialog's form. */
function siteBody(f: FormData, s?: Site) {
  const fields = DOMAINS.filter((d) => f.get(`field-${d}`) === "on");
  const days = String(f.get("refreshDays") ?? "").trim();
  return {
    host: s?.host ?? String(f.get("host")).trim(),
    trust: String(f.get("trust")),
    license: optional(f.get("license")),
    group: optional(f.get("group")),
    note: optional(f.get("note")),
    fields: fields.length ? fields : null,
    kind: optional(f.get("kind")),
    refreshDays: days ? Number(days) : null,
  };
}

/** A site's fields in the dialog (its host is the dialog's title when it is changed). */
function SiteForm({ site: s }: { site?: Site }) {
  const label = "grid gap-1";
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {s ? null : (
        <label className={`${label} sm:col-span-2`}>
          {t("knowledge.trusted.host")}
          <input className={field} name="host" required maxLength={200} />
          <span className="text-slate-500">{t("knowledge.trusted.hostHint")}</span>
        </label>
      )}
      {s?.builtIn && <p className="text-slate-500 sm:col-span-2">{t("knowledge.trusted.builtInHint")}</p>}
      <label className={label}>
        {t("knowledge.trusted.trust")}
        <select className={field} name="trust" defaultValue={s?.trust ?? "expert"}>
          {TRUSTS.map((x) => (
            <option key={x} value={x}>
              {t(`knowledge.trust.${x}`)}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        {t("knowledge.trusted.license")}
        <select className={field} name="license" defaultValue={s?.license ?? ""}>
          <option value="">{t("knowledge.trusted.licenseFromPage")}</option>
          {LICENSES.map((x) => (
            <option key={x} value={x}>
              {t(`knowledge.licenses.${x}`)}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        {t("knowledge.trusted.group")}
        <input className={field} name="group" maxLength={200} defaultValue={s?.group ?? ""} />
        <span className="text-slate-500">{t("knowledge.trusted.groupHint")}</span>
      </label>
      <label className={label}>
        {t("knowledge.trusted.note")}
        <input className={field} name="note" maxLength={500} defaultValue={s?.note ?? ""} />
      </label>
      {/* A built-in entry's kind is what its address suggests; saved as its own entry it stays so unless chosen. */}
      <label className={label}>
        {t("knowledge.trusted.kind")}
        <select className={field} name="kind" defaultValue={s && !s.builtIn ? (s.kind ?? "") : ""}>
          <option value="">{t("knowledge.trusted.kindAuto")}</option>
          {KINDS.map((x) => (
            <option key={x} value={x}>
              {t(`knowledge.kinds.${x}`)}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        {t("knowledge.trusted.refreshDays")}
        <input
          className={`${field} w-32`}
          name="refreshDays"
          type="number"
          min={1}
          max={365}
          defaultValue={s?.refreshDays ?? ""}
        />
        <span className="text-slate-500">{t("knowledge.trusted.refreshHint")}</span>
      </label>
      <fieldset className="grid gap-1 sm:col-span-2">
        <legend>
          {t("knowledge.trusted.fields")} <span className="text-slate-500">{t("knowledge.trusted.fieldsHint")}</span>
        </legend>
        <div className="flex flex-wrap gap-3">
          {DOMAINS.map((d) => (
            <label key={d} className="flex items-center gap-1">
              <input type="checkbox" name={`field-${d}`} defaultChecked={!!s?.fields?.includes(d)} />
              {t(`knowledge.domains.${d}`)}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
