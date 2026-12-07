"use client";

/** The knowledge's card of links the site reads, with the form that adds or changes one. */
import { useState, type FormEvent } from "react";
import { Dialog, Fold } from "@/components/fold";
import { Alert, button, danger, field, quiet, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { KnowledgeLink } from "@/lib/site-assistant";
import { Badge, Field, tk, type Run } from "../shared";
import { K, usedLine, type Part, type View } from "./common";

/** What the site found when it read a link, in one line. */
function stateLine(l: KnowledgeLink): { text: string; tone: "green" | "amber" | "red" | "slate" } {
  if (!l.enabled) return { text: t("siteAssistant.knowledge.links.disabled"), tone: "slate" };
  const s = l.state;
  if (!s || !s.current) return { text: t("siteAssistant.knowledge.links.waiting"), tone: "slate" };
  if (s.error && !s.pages) return { text: s.error, tone: "red" };
  return {
    text: t("siteAssistant.knowledge.links.read", { date: when(s.readAt), pages: s.pages, parts: s.parts }),
    tone: s.error ? "amber" : "green",
  };
}

/** The links the site reads, each with what it found; added and changed in a dialog. */
export function Links({ view, write, busy, run, error }: Part) {
  const list = view.links ?? [];
  const days = view.useDays ?? 30;
  const [editing, setEditing] = useState<KnowledgeLink | "new" | null>(null);
  const troubled = list.filter((l) => l.enabled && l.state?.current && l.state.error).length;
  return (
    <Fold
      card
      testId="knowledge-links"
      title={t("siteAssistant.knowledge.links.title")}
      meta={[
        t("siteAssistant.knowledge.links.summary", { count: list.length }),
        troubled ? t("siteAssistant.knowledge.links.troubled", { count: troubled }) : null,
      ]
        .filter(Boolean)
        .join(" · ")}
      aside={
        <>
          {troubled > 0 && <Badge tone="amber">{troubled}</Badge>}
          {write && (
            <button type="button" className={quiet} onClick={() => setEditing("new")}>
              + {t("siteAssistant.knowledge.links.add")}
            </button>
          )}
        </>
      }
    >
      <p className="text-xs text-slate-500">{t("siteAssistant.knowledge.links.intro")}</p>
      <div className="space-y-2">
        {list.length === 0 && <p className="py-2 text-slate-500">{t("siteAssistant.knowledge.links.none")}</p>}
        {list.map((l) => {
          const state = stateLine(l);
          return (
            <Fold
              key={l.id}
              testId={`link-${l.id}`}
              title={l.title || l.url}
              meta={[l.title ? l.url : null, state.text, usedLine(l.uses, days)].filter(Boolean).join(" · ")}
              aside={<Badge tone={state.tone}>{tk(`siteAssistant.knowledge.links.tone.${state.tone}`)}</Badge>}
            >
              <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[10rem_1fr]">
                <dt className="text-slate-500">{t("siteAssistant.knowledge.links.url")}</dt>
                <dd className="break-all">
                  <a className="text-brand-600 underline" href={l.url} target="_blank" rel="noreferrer noopener">
                    {l.url}
                  </a>
                </dd>
                <dt className="text-slate-500">{t("siteAssistant.knowledge.links.subpages")}</dt>
                <dd>
                  {l.subpages
                    ? t("siteAssistant.knowledge.links.subpagesUpTo", { max: l.maxPages })
                    : t("siteAssistant.knowledge.links.onlyThis")}
                </dd>
                {l.state?.current && (
                  <>
                    <dt className="text-slate-500">{t("siteAssistant.knowledge.links.found")}</dt>
                    <dd>
                      {t("siteAssistant.knowledge.links.foundLine", {
                        pages: l.state.pages,
                        parts: l.state.parts,
                        skipped: l.state.skipped,
                      })}
                    </dd>
                  </>
                )}
                {l.state?.error && (
                  <>
                    <dt className="text-slate-500">{t("siteAssistant.knowledge.links.error")}</dt>
                    <dd className="text-amber-900">{l.state.error}</dd>
                  </>
                )}
                <dt className="text-slate-500">{t("siteAssistant.changedAt")}</dt>
                <dd>{t("siteAssistant.savedBy", { date: when(l.updatedAt), name: l.updatedBy ?? "—" })}</dd>
              </dl>
              {write && (
                <div className="flex gap-2">
                  <button type="button" className={quiet} onClick={() => setEditing(l)}>
                    {t("siteAssistant.connections.change")}
                  </button>
                  <button
                    type="button"
                    className={danger}
                    disabled={busy}
                    onClick={() =>
                      window.confirm(t("siteAssistant.knowledge.links.removeConfirm", { url: l.url })) &&
                      void run(() => api(`${K}/links/${l.id}`, undefined, "DELETE"))
                    }
                  >
                    {t("siteAssistant.remove")}
                  </button>
                </div>
              )}
            </Fold>
          );
        })}
      </div>
      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === "new" ? t("siteAssistant.knowledge.links.add") : t("siteAssistant.knowledge.links.change")}
      >
        {editing !== null && (
          <LinkForm
            link={editing === "new" ? undefined : editing}
            busy={busy}
            run={run}
            error={error ?? null}
            onDone={() => setEditing(null)}
          />
        )}
      </Dialog>
    </Fold>
  );
}

function LinkForm({
  link,
  busy,
  run,
  error,
  onDone,
}: {
  link?: KnowledgeLink;
  busy: boolean;
  run: Run<View>;
  error: string | null;
  onDone: () => void;
}) {
  const [subpages, setSubpages] = useState(link?.subpages ?? false);
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      url: String(f.get("url") ?? "").trim(),
      title: String(f.get("title") ?? "").trim() || undefined,
      subpages,
      maxPages: Number(f.get("maxPages") ?? 20),
      enabled: !!f.get("enabled"),
    };
    void run(() => (link ? api(`${K}/links/${link.id}`, undefined, "PUT", body) : api(`${K}/links`, body))).then(
      (ok) => ok && onDone(),
    );
  }
  return (
    <form onSubmit={save} className="space-y-3">
      <Field label={t("siteAssistant.knowledge.links.url")} hint={t("siteAssistant.knowledge.links.urlHint")}>
        <input
          className={field}
          name="url"
          type="url"
          required
          maxLength={500}
          defaultValue={link?.url ?? ""}
          placeholder="https://docs.example.com/manage"
          spellCheck={false}
          autoFocus
        />
      </Field>
      <Field label={t("siteAssistant.knowledge.links.name")} hint={t("siteAssistant.knowledge.links.nameHint")}>
        <input className={field} name="title" maxLength={200} defaultValue={link?.title ?? ""} />
      </Field>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={subpages} onChange={(e) => setSubpages(e.target.checked)} />
        <span>
          {t("siteAssistant.knowledge.links.withSubpages")}
          <span className="block text-xs text-slate-500">{t("siteAssistant.knowledge.links.withSubpagesHint")}</span>
        </span>
      </label>
      {subpages && (
        <Field label={t("siteAssistant.knowledge.links.maxPages")}>
          <input
            className={`${field} w-28`}
            name="maxPages"
            type="number"
            min={1}
            max={200}
            defaultValue={link?.maxPages ?? 20}
          />
        </Field>
      )}
      <label className="flex items-center gap-2">
        <input type="checkbox" name="enabled" defaultChecked={link?.enabled ?? true} />{" "}
        {t("siteAssistant.knowledge.links.enabled")}
      </label>
      <Alert text={error} />
      <div className="flex justify-end gap-2">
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
