"use client";

import { useState, type FormEvent } from "react";
import { Count } from "@/components/parts";
import { Alert, button, card, danger, field, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { useConfirm } from "@/components/dialog";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

interface Moderator {
  accountId: string;
  email: string;
  name: string;
  since: string;
}
interface Area {
  id: string;
  title: string;
  description: string;
  moderatorsPost: boolean;
  questions: boolean;
  position: number;
  archived: boolean;
  topics: number;
}
interface Report {
  id: string;
  areaId: string;
  areaTitle: string;
  topicTitle: string;
  postId: string;
  body: string;
  hidden: boolean;
  authorId: string | null;
  authorName: string | null;
  authorEmail: string | null;
  reason: string;
  reporter: string | null;
  notice: boolean;
  createdAt: string;
}
interface Muted {
  areaId: string;
  areaTitle: string;
  accountId: string;
  name: string;
  email: string;
  until: string;
  reason: string;
}
interface Data {
  moderators: Moderator[];
  areas: Area[];
  reports: Report[];
  mutes: Muted[];
}

const TABS = ["reports", "areas", "mutes", "moderators"] as const;
const load = async (): Promise<Data> => {
  const [m, a, r, x] = await Promise.all([
    api<{ moderators: Moderator[] }>("/community/moderators"),
    api<{ areas: Area[] }>("/community/areas"),
    api<{ reports: Report[] }>("/community/reports"),
    api<{ mutes: Muted[] }>("/community/mutes"),
  ]);
  return { moderators: m.moderators, areas: a.areas, reports: r.reports, mutes: x.mutes };
};

/**
 * The platform's community (the portal's ADR 0450): its general areas, the reports and mutes of the
 * platform's areas, and the moderators who keep order there in the portal. Decisions go to the
 * portal as jobs, which tells the authors (statements of reasons).
 */
export default function CommunityPage() {
  return (
    <Shell>
      <CommunityBody />
    </Shell>
  );
}

function CommunityBody() {
  const { data, error, busy, act } = useData(load);
  const write = useMay("community");
  const [tab, setTab] = useTab(TABS);
  return (
    <>
      <Title title={t("community.title")} intro={t("community.intro")} />
      <Alert text={error} />
      {data && (
        <>
          <Tabs
            tabs={TABS}
            value={tab}
            onPick={setTab}
            label={(k) => t(`community.tabs.${k}`)}
            badge={(k) => (
              <Count
                n={
                  k === "reports"
                    ? data.reports.length
                    : k === "areas"
                      ? data.areas.length
                      : k === "mutes"
                        ? data.mutes.length
                        : data.moderators.length
                }
              />
            )}
          />
          {tab === "reports" && (
            <Panel id="reports">
              <Reports data={data} write={write} busy={busy} act={act} />
            </Panel>
          )}
          {tab === "areas" && (
            <Panel id="areas">
              <Areas data={data} write={write} busy={busy} act={act} />
            </Panel>
          )}
          {tab === "mutes" && (
            <Panel id="mutes">
              <Mutes data={data} write={write} busy={busy} act={act} />
            </Panel>
          )}
          {tab === "moderators" && (
            <Panel id="moderators">
              <Moderators data={data} write={write} busy={busy} act={act} />
            </Panel>
          )}
        </>
      )}
    </>
  );
}

type Part = { data: Data; write: boolean; busy: boolean; act: <R>(fn: () => Promise<R>) => Promise<R | undefined> };

function Reports({ data, write, busy, act }: Part) {
  const [open, setOpen] = useState<string | null>(null);
  const [muting, setMuting] = useState<string | null>(null);
  if (!data.reports.length) return <p className="text-sm text-slate-500">{t("community.noReports")}</p>;
  function decide(e: FormEvent<HTMLFormElement>, r: Report) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const outcome = String(f.get("outcome"));
    const facts = String(f.get("facts") ?? "").trim(),
      rule = String(f.get("rule") ?? "").trim();
    if (outcome === "removed") void act(() => api(`/community/posts/${r.postId}/remove`, { reason: facts, rule }));
    else
      void act(() =>
        api(`/community/reports/${r.id}/resolve`, { outcome, facts, ground: String(f.get("ground")), rule }),
      );
    setOpen(null);
  }
  function mute(e: FormEvent<HTMLFormElement>, r: Report) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void act(() =>
      api(`/community/areas/${r.areaId}/mutes`, {
        accountId: r.authorId,
        days: Number(f.get("days")),
        reason: String(f.get("reason") ?? "").trim(),
        rule: String(f.get("rule") ?? "").trim(),
      }),
    );
    setMuting(null);
  }
  return (
    <ul className="space-y-3">
      {data.reports.map((r) => (
        <li key={r.id} className={`${card} space-y-2 px-4 py-3 text-sm`}>
          <p className="text-xs text-slate-500">
            {r.areaTitle} · {r.topicTitle} · {when(r.createdAt)}
            {r.notice && (
              <>
                {" "}
                · <span className="font-semibold text-amber-700">{t("community.notice")}</span>
              </>
            )}
          </p>
          <p className="whitespace-pre-wrap">{r.body || t("community.deleted")}</p>
          <p className="text-xs text-slate-600">
            {t("community.author")}: {r.authorName || "—"}{" "}
            {r.authorEmail && <span className="text-slate-400">{r.authorEmail}</span>}
          </p>
          <p className="text-xs text-slate-600">
            {t("community.reason")}: {r.reason} ({r.reporter || "—"})
          </p>
          {write &&
            (open === r.id ? (
              <form onSubmit={(e) => decide(e, r)} className="grid gap-2">
                <select className={field} name="outcome" defaultValue="kept" aria-label={t("community.outcome")}>
                  <option value="kept">{t("community.kept")}</option>
                  <option value="hidden">{t("community.hidden")}</option>
                  <option value="removed">{t("community.removed")}</option>
                </select>
                <textarea
                  className={field}
                  name="facts"
                  rows={3}
                  maxLength={3000}
                  placeholder={t("community.facts")}
                  aria-label={t("community.facts")}
                />
                <div className="flex flex-wrap gap-2">
                  <select className={field} name="ground" defaultValue="terms" aria-label={t("community.ground")}>
                    <option value="terms">{t("community.terms")}</option>
                    <option value="law">{t("community.law")}</option>
                  </select>
                  <input
                    className={`${field} min-w-64 flex-1`}
                    name="rule"
                    maxLength={500}
                    placeholder={t("community.rule")}
                    aria-label={t("community.rule")}
                  />
                </div>
                <p className="text-xs text-slate-500">{t("community.decideHint")}</p>
                <div className="flex gap-2">
                  <button className={button} disabled={busy}>
                    {t("community.decide")}
                  </button>
                  <button type="button" className={quiet} onClick={() => setOpen(null)}>
                    {t("community.cancel")}
                  </button>
                </div>
              </form>
            ) : muting === r.id ? (
              <form onSubmit={(e) => mute(e, r)} className="grid gap-2">
                <p className="text-xs text-slate-600">
                  {t("community.muteWho", { name: r.authorName || r.authorEmail || "—", area: r.areaTitle })}
                </p>
                <div className="flex flex-wrap gap-2">
                  <label className="flex items-center gap-2">
                    {t("community.muteDays")}
                    <input
                      className={`${field} w-24`}
                      name="days"
                      type="number"
                      min={1}
                      max={365}
                      defaultValue={7}
                      required
                    />
                  </label>
                  <input
                    className={`${field} min-w-64 flex-1`}
                    name="rule"
                    maxLength={500}
                    placeholder={t("community.rule")}
                    aria-label={t("community.rule")}
                  />
                </div>
                <textarea
                  className={field}
                  name="reason"
                  rows={2}
                  maxLength={500}
                  required
                  placeholder={t("community.muteReason")}
                  aria-label={t("community.muteReason")}
                />
                <p className="text-xs text-slate-500">{t("community.muteHint")}</p>
                <div className="flex gap-2">
                  <button className={danger} disabled={busy}>
                    {t("community.mute")}
                  </button>
                  <button type="button" className={quiet} onClick={() => setMuting(null)}>
                    {t("community.cancel")}
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button type="button" className={quiet} disabled={busy} onClick={() => setOpen(r.id)}>
                  {t("community.decide")}
                </button>
                {r.authorId && (
                  <button type="button" className={quiet} disabled={busy} onClick={() => setMuting(r.id)}>
                    {t("community.mute")}
                  </button>
                )}
              </div>
            ))}
        </li>
      ))}
    </ul>
  );
}

function Areas({ data, write, busy, act }: Part) {
  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      f = new FormData(form);
    void act(() =>
      api("/community/areas", {
        title: String(f.get("title")).trim(),
        description: String(f.get("description") ?? "").trim(),
        moderatorsPost: f.get("moderatorsPost") === "on",
        questions: f.get("questions") === "on",
      }),
    ).then((r) => {
      if (r) form.reset();
    });
  }
  const change = (a: Area, body: Partial<Area>) => void act(() => api(`/community/areas/${a.id}`, body, "PATCH"));
  return (
    <>
      {write && (
        <form onSubmit={add} className={`${card} grid gap-2 px-4 py-3 text-sm`}>
          <input
            className={field}
            name="title"
            required
            maxLength={120}
            placeholder={t("community.areaTitle")}
            aria-label={t("community.areaTitle")}
          />
          <textarea
            className={field}
            name="description"
            rows={2}
            maxLength={2000}
            placeholder={t("community.areaDescription")}
            aria-label={t("community.areaDescription")}
          />
          <label className="flex items-center gap-2">
            <input type="checkbox" name="moderatorsPost" />
            {t("community.moderatorsPost")}
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="questions" />
            {t("community.questions")}
          </label>
          <div>
            <button className={button} disabled={busy}>
              {t("community.createArea")}
            </button>
          </div>
        </form>
      )}
      <ul className={`${card} divide-y divide-slate-100 text-sm`}>
        {data.areas.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center gap-x-3 px-4 py-2">
            <span className={`font-medium ${a.archived ? "text-slate-400" : ""}`}>{a.title}</span>
            <span className="text-xs text-slate-500">
              {t("community.topics", { n: String(a.topics) })}
              {a.moderatorsPost ? ` · ${t("community.moderatorsPost")}` : ""}
              {a.archived ? ` · ${t("community.archived")}` : ""}
            </span>
            <span className="flex-1" />
            {write && (
              <button
                type="button"
                className={quiet}
                disabled={busy}
                onClick={() => change(a, { archived: !a.archived })}
              >
                {t(a.archived ? "community.unarchive" : "community.archive")}
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function Mutes({ data, write, busy, act }: Part) {
  if (!data.mutes.length) return <p className="text-sm text-slate-500">{t("community.noMutes")}</p>;
  return (
    <ul className={`${card} divide-y divide-slate-100 text-sm`}>
      {data.mutes.map((m) => (
        <li key={`${m.areaId}-${m.accountId}`} className="flex flex-wrap items-center gap-x-3 px-4 py-2">
          <span className="font-medium">{m.name || m.email}</span>
          <span className="text-slate-600">{m.areaTitle}</span>
          <span className="text-xs text-slate-400">
            {t("community.until", { at: when(m.until) })} · {m.reason}
          </span>
          <span className="flex-1" />
          {write && (
            <button
              type="button"
              className={quiet}
              disabled={busy}
              onClick={() =>
                void act(() => api(`/community/areas/${m.areaId}/mutes/${m.accountId}`, undefined, "DELETE"))
              }
            >
              {t("community.unmute")}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function Moderators({ data, write, busy, act }: Part) {
  const ask = useConfirm();
  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    void act(() => api("/community/moderators", { email: String(new FormData(form).get("email")).trim() })).then(
      (r) => {
        if (r) form.reset();
      },
    );
  }
  async function remove(m: Moderator) {
    const ok = await ask.confirm({
      title: t("community.remove"),
      body: t("community.removeConfirm", { email: m.email }),
      confirmLabel: t("community.remove"),
      danger: true,
    });
    if (ok) void act(() => api(`/community/moderators/${m.accountId}`, undefined, "DELETE"));
  }
  return (
    <>
      {ask.element}
      <p className="text-sm text-slate-500">{t("community.moderatorsIntro")}</p>
      {write && (
        <form onSubmit={add} className="flex flex-wrap gap-2">
          <input
            className={`${field} min-w-72`}
            name="email"
            type="email"
            required
            maxLength={320}
            placeholder={t("community.email")}
            aria-label={t("community.email")}
          />
          <button className={button} disabled={busy}>
            {t("community.add")}
          </button>
        </form>
      )}
      {data.moderators.length === 0 && <p className="text-sm text-slate-500">{t("community.none")}</p>}
      {data.moderators.length > 0 && (
        <ul className={`${card} divide-y divide-slate-100 text-sm`}>
          {data.moderators.map((m) => (
            <li key={m.accountId} className="flex flex-wrap items-center gap-x-3 px-4 py-2">
              <span className="font-medium">{m.name || m.email}</span>
              <span className="text-slate-600">{m.email}</span>
              <span className="text-xs text-slate-400">{t("community.since", { at: when(m.since) })}</span>
              <span className="flex-1" />
              {write && (
                <button type="button" className={danger} disabled={busy} onClick={() => void remove(m)}>
                  {t("community.remove")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
