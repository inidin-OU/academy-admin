"use client";

/** The knowledge's first two cards: the site's own sources, switched on and off, and the own websites. */
import { useState, type FormEvent } from "react";
import { Dialog, Fold } from "@/components/fold";
import { Alert, button, danger, field, quiet } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { Badge, Field, tk } from "../shared";
import { K, usedLine, type Part } from "./common";

/** The site's own sources (handbooks and the like), each switched on or off. */
export function Builtin({ view, write, busy, run }: Part) {
  const list = view.builtin ?? [];
  const on = list.filter((b) => b.enabled).length;
  const days = view.useDays ?? 30;
  return (
    <Fold
      card
      testId="knowledge-builtin"
      title={t("siteAssistant.knowledge.builtin.title")}
      meta={t("siteAssistant.knowledge.builtin.summary", { on, all: list.length })}
    >
      <p className="text-xs text-slate-500">{t("siteAssistant.knowledge.builtin.intro")}</p>
      <div className="space-y-2">
        {list.map((b) => (
          <Fold
            key={b.key}
            title={tk(`siteAssistant.knowledge.builtin.${b.key}.title`)}
            meta={[tk(`siteAssistant.knowledge.builtin.${b.key}.hint`), usedLine(b.uses, days)]
              .filter(Boolean)
              .join(" · ")}
            aside={
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={b.enabled}
                  disabled={!write || busy}
                  onChange={(e) =>
                    void run(() => api(`${K}/builtin/${b.key}`, undefined, "PUT", { enabled: e.target.checked }))
                  }
                />
                <Badge tone={b.enabled ? "green" : "slate"}>
                  {b.enabled ? t("siteAssistant.knowledge.on") : t("siteAssistant.knowledge.off")}
                </Badge>
              </label>
            }
          />
        ))}
      </div>
    </Fold>
  );
}

/** The own websites the assistant may name and link, added and removed in a dialog. */
export function Domains({ view, write, busy, run, error }: Part) {
  const list = view.domains ?? [];
  const [adding, setAdding] = useState(false);
  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const host = String(f.get("host") ?? "")
      .trim()
      .toLowerCase();
    void run(() =>
      api(`${K}/domains/${encodeURIComponent(host)}`, undefined, "PUT", {
        note: String(f.get("note") ?? "").trim() || undefined,
      }),
    ).then((ok) => ok && setAdding(false));
  }
  return (
    <Fold
      card
      testId="knowledge-domains"
      title={t("siteAssistant.knowledge.domains.title")}
      meta={t("siteAssistant.knowledge.domains.summary", { count: list.length })}
      aside={
        write && (
          <button type="button" className={quiet} onClick={() => setAdding(true)}>
            + {t("siteAssistant.knowledge.domains.add")}
          </button>
        )
      }
    >
      <p className="text-xs text-slate-500">{t("siteAssistant.knowledge.domains.intro")}</p>
      <div className="space-y-2">
        {list.length === 0 && <p className="py-2 text-slate-500">{t("siteAssistant.knowledge.domains.none")}</p>}
        {list.map((d) => (
          <Fold
            key={d.host}
            title={<span className="font-mono">{d.host}</span>}
            meta={d.note ?? undefined}
            aside={
              write && (
                <button
                  type="button"
                  className={danger}
                  disabled={busy}
                  onClick={() =>
                    window.confirm(t("siteAssistant.knowledge.domains.removeConfirm", { host: d.host })) &&
                    void run(() => api(`${K}/domains/${encodeURIComponent(d.host)}`, undefined, "DELETE"))
                  }
                >
                  {t("siteAssistant.remove")}
                </button>
              )
            }
          />
        ))}
      </div>
      <Dialog open={adding} onClose={() => setAdding(false)} title={t("siteAssistant.knowledge.domains.add")} size="sm">
        <form onSubmit={add} className="space-y-3">
          <Field label={t("siteAssistant.knowledge.domains.host")} hint={t("siteAssistant.knowledge.domains.hostHint")}>
            <input
              className={field}
              name="host"
              required
              maxLength={253}
              placeholder="example.com"
              spellCheck={false}
              autoFocus
            />
          </Field>
          <Field label={t("siteAssistant.knowledge.domains.note")}>
            <input className={field} name="note" maxLength={200} />
          </Field>
          <Alert text={error ?? null} />
          <div className="flex justify-end gap-2">
            <button type="button" className={quiet} onClick={() => setAdding(false)}>
              {t("siteAssistant.cancel")}
            </button>
            <button className={button} disabled={busy}>
              {t("siteAssistant.save")}
            </button>
          </div>
        </form>
      </Dialog>
    </Fold>
  );
}
