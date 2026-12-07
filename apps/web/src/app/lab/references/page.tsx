"use client";

import Link from "next/link";
import type { FormEvent } from "react";
import { Count } from "@/components/parts";
import { Alert, button, card, danger, field, Shell, Title, useMay, useData, when } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { useConfirm } from "@/components/dialog";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

interface Author {
  accountId: string;
  name: string;
  email: string;
  since: string;
  projects: number;
}
interface Project {
  id: string;
  title: string;
  language: string;
  author: string;
  authorEmail: string;
  milestones: number;
  environment: string | null;
  updatedAt: string;
}
const TABS = ["projects", "authors"] as const;
const load = async () => {
  const [a, p] = await Promise.all([
    api<{ authors: Author[] }>("/lab/reference-authors"),
    api<{ projects: Project[] }>("/lab/reference-projects"),
  ]);
  return { authors: a.authors, projects: p.projects };
};

/** The lab's reference projects and the platform accounts that build them (the portal's ADR 0450). */
export default function LabReferencesPage() {
  return (
    <Shell>
      <ReferencesBody />
    </Shell>
  );
}

function ReferencesBody() {
  const { data, error, busy, act } = useData(load);
  const write = useMay("labReferences");
  const [tab, setTab] = useTab(TABS);
  const ask = useConfirm();
  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    void act(() => api("/lab/reference-authors", { email: String(new FormData(form).get("email")).trim() })).then(
      (r) => {
        if (r) form.reset();
      },
    );
  }
  async function remove(a: Author) {
    const ok = await ask.confirm({
      title: t("labReferences.remove"),
      body: t("labReferences.removeConfirm", { email: a.email }),
      confirmLabel: t("labReferences.remove"),
      danger: true,
    });
    if (ok) void act(() => api(`/lab/reference-authors/${a.accountId}`, undefined, "DELETE"));
  }
  return (
    <>
      {ask.element}
      <Title title={t("labReferences.title")} intro={t("labReferences.intro")} />
      <Alert text={error} />
      {data && (
        <>
          <Tabs
            tabs={TABS}
            value={tab}
            onPick={setTab}
            label={(k) => t(`labReferences.tabs.${k}`)}
            badge={(k) => <Count n={k === "projects" ? data.projects.length : data.authors.length} />}
          />
          {tab === "projects" && (
            <Panel id="projects">
              {data.projects.length === 0 && <p className="text-sm text-slate-500">{t("labReferences.noProjects")}</p>}
              {data.projects.length > 0 && (
                <ul className={`${card} divide-y divide-slate-100 text-sm`}>
                  {data.projects.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-x-3 px-4 py-2">
                      <span className="font-medium">{p.title}</span>
                      <span className="text-xs text-slate-500">
                        {p.language} · {t("labReferences.milestones", { n: p.milestones })} ·{" "}
                        {p.environment ?? t("labReferences.noEnvironment")}
                      </span>
                      <span className="text-xs text-slate-400">
                        {t("labReferences.by", { name: p.author || p.authorEmail })} · {when(p.updatedAt)}
                      </span>
                      <span className="flex-1" />
                      <Link className="text-brand-600 underline" href={`/lab/playthroughs?project=${p.id}`}>
                        {t("labReferences.play")}
                      </Link>
                      <span className="font-mono text-xs text-slate-400">{p.id}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          )}
          {tab === "authors" && (
            <Panel id="authors">
              {write && (
                <form onSubmit={add} className="flex flex-wrap gap-2">
                  <input
                    className={`${field} min-w-72`}
                    name="email"
                    type="email"
                    required
                    maxLength={320}
                    placeholder={t("labReferences.email")}
                    aria-label={t("labReferences.email")}
                  />
                  <button className={button} disabled={busy}>
                    {t("labReferences.add")}
                  </button>
                </form>
              )}
              {data.authors.length === 0 && <p className="text-sm text-slate-500">{t("labReferences.none")}</p>}
              {data.authors.length > 0 && (
                <ul className={`${card} divide-y divide-slate-100 text-sm`}>
                  {data.authors.map((a) => (
                    <li key={a.accountId} className="flex flex-wrap items-center gap-x-3 px-4 py-2">
                      <span className="font-medium">{a.name || a.email}</span>
                      <span className="text-slate-600">{a.email}</span>
                      <span className="text-xs text-slate-400">
                        {t("labReferences.projects", { n: a.projects })} ·{" "}
                        {t("labReferences.since", { at: when(a.since) })}
                      </span>
                      <span className="flex-1" />
                      {write && (
                        <button type="button" className={danger} disabled={busy} onClick={() => void remove(a)}>
                          {t("labReferences.remove")}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          )}
        </>
      )}
    </>
  );
}
