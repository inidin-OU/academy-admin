"use client";

import { useState, type FormEvent } from "react";
import { Dialog, Fold } from "@/components/fold";
import { Alert, button, card, danger, field, quiet, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { VENDORS, type Connection, type SiteAssistantView, type Vendor } from "@/lib/site-assistant";
import { Field, tk, useRun, type Run } from "./shared";

/** Provider accounts: one row each; adding and changing in a dialog. */
export function Connections({
  view,
  write,
  onView,
}: {
  view: SiteAssistantView;
  write: boolean;
  onView: (v: SiteAssistantView) => void;
}) {
  const { busy, error, run } = useRun(onView);
  const [editing, setEditing] = useState<Connection | "new" | null>(null);
  const remove = (c: Connection) => {
    if (window.confirm(t("siteAssistant.connections.removeConfirm", { name: c.name })))
      void run(() => api(`/site-assistant/connections/${c.name}`, undefined, "DELETE"));
  };
  return (
    <section className={`${card} space-y-2 px-4 py-4 text-sm`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-900">{t("siteAssistant.connections.title")}</h2>
          <p className="text-xs text-slate-500">{t("siteAssistant.connections.intro")}</p>
        </div>
        {write && (
          <button type="button" className={button} onClick={() => setEditing("new")}>
            + {t("siteAssistant.connections.add")}
          </button>
        )}
      </div>
      <Alert text={error} />
      {view.connections.length === 0 && <p className="text-slate-500">{t("siteAssistant.connections.none")}</p>}
      <div className="space-y-2">
        {view.connections.map((c) => (
          <Fold
            key={c.name}
            testId={`connection-${c.name}`}
            title={<span className="font-mono">{c.name}</span>}
            meta={[
              tk(`siteAssistant.vendors.${c.vendor}`),
              c.hasKey
                ? t("siteAssistant.connections.keyHint", { hint: c.keyHint ?? "…" })
                : t("siteAssistant.connections.noKey"),
            ].join(" · ")}
            aside={
              write && (
                <>
                  <button type="button" className={quiet} disabled={busy} onClick={() => setEditing(c)}>
                    {t("siteAssistant.connections.change")}
                  </button>
                  <button type="button" className={danger} disabled={busy} onClick={() => remove(c)}>
                    {t("siteAssistant.remove")}
                  </button>
                </>
              )
            }
          >
            <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[10rem_1fr]">
              {c.url && (
                <>
                  <dt className="text-slate-500">{t("siteAssistant.connections.url")}</dt>
                  <dd className="break-all font-mono">{c.url}</dd>
                </>
              )}
              <dt className="text-slate-500">{t("siteAssistant.changedAt")}</dt>
              <dd>{when(c.updatedAt)}</dd>
            </dl>
          </Fold>
        ))}
      </div>
      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={
          editing === "new"
            ? t("siteAssistant.connections.add")
            : editing
              ? t("siteAssistant.connections.changeTitle", { name: editing.name })
              : ""
        }
      >
        {editing !== null && (
          <ConnectionForm
            connection={editing === "new" ? undefined : editing}
            busy={busy}
            error={error}
            run={run}
            onDone={() => setEditing(null)}
          />
        )}
      </Dialog>
    </section>
  );
}

function ConnectionForm({
  connection: c,
  busy,
  error,
  run,
  onDone,
}: {
  connection?: Connection;
  busy: boolean;
  error: string | null;
  run: Run<SiteAssistantView>;
  onDone: () => void;
}) {
  const [vendor, setVendor] = useState<Vendor>(c?.vendor ?? "openai");
  const own = vendor === "openai-compatible";
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = c?.name ?? String(f.get("name") ?? "").trim();
    const key = String(f.get("apiKey") ?? "").trim();
    const body = {
      vendor,
      ...(own ? { url: String(f.get("url") ?? "").trim() } : {}),
      ...(key ? { apiKey: key } : {}),
      ...(f.get("skipCheck") ? { skipCheck: true } : {}),
    };
    void run(() => api(`/site-assistant/connections/${encodeURIComponent(name)}`, undefined, "PUT", body)).then(
      (ok) => ok && onDone(),
    );
  }
  return (
    <form onSubmit={save} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {!c && (
        <Field label={t("siteAssistant.connections.name")} hint={t("siteAssistant.connections.nameHint")}>
          <input
            className={field}
            name="name"
            required
            pattern="[a-z][a-z0-9\-]{0,31}"
            maxLength={32}
            spellCheck={false}
            autoFocus
          />
        </Field>
      )}
      <Field label={t("siteAssistant.connections.vendor")}>
        <select className={field} value={vendor} onChange={(e) => setVendor(e.target.value as Vendor)}>
          {VENDORS.map((v) => (
            <option key={v} value={v}>
              {tk(`siteAssistant.vendors.${v}`)}
            </option>
          ))}
        </select>
      </Field>
      {own && (
        <Field wide label={t("siteAssistant.connections.url")} hint={t("siteAssistant.connections.urlHint")}>
          <input
            className={field}
            name="url"
            type="url"
            required
            maxLength={500}
            defaultValue={c?.url ?? ""}
            placeholder="https://llm.example.eu/v1"
            spellCheck={false}
          />
        </Field>
      )}
      <Field
        wide
        label={c?.hasKey ? t("siteAssistant.connections.newKey") : t("siteAssistant.connections.apiKey")}
        hint={
          c
            ? t("siteAssistant.connections.newKeyHint")
            : own
              ? t("siteAssistant.connections.ownKeyHint")
              : t("siteAssistant.connections.apiKeyHint")
        }
      >
        <input
          className={field}
          name="apiKey"
          type="password"
          autoComplete="off"
          spellCheck={false}
          minLength={8}
          maxLength={500}
          required={!c && !own}
        />
      </Field>
      <label className="flex items-center gap-2 sm:col-span-2">
        <input type="checkbox" name="skipCheck" /> {t("siteAssistant.connections.skipCheck")}
      </label>
      <div className="sm:col-span-2">
        <Alert text={error} />
      </div>
      <div className="flex justify-end gap-2 sm:col-span-2">
        <button type="button" className={quiet} onClick={onDone}>
          {t("siteAssistant.cancel")}
        </button>
        <button className={button} disabled={busy}>
          {busy ? t("siteAssistant.saving") : t("siteAssistant.save")}
        </button>
      </div>
    </form>
  );
}
