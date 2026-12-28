"use client";

/**
 * The mascot page: the tabs, the overview and the whole-set upload. The pictures, the speech loops and the
 * folder upload are parts of their own beside it; the data's shape and the senders are in model.ts.
 */
import { useState } from "react";
import { useConfirm } from "@/components/dialog";
import { More, Stats } from "@/components/parts";
import { Alert, card, danger, quiet, Shell, Title, useData, useMay } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api, ApiError } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";
import { Folder } from "./folder";
import { type ManifestFile, type Outcome, type View } from "./model";
import { About, Names } from "./names";
import { Failures, FolderPicker } from "./pickers";
import { Slots } from "./slots";
import { Speech } from "./speech";

const load = () => api<View>("/mascot");

const TABS = ["overview", "pictures", "speech", "upload"] as const;

/**
 * The mascot (the portal's ADR 0365): the operator's figure by slot, a whole set, a folder by names, or
 * one slot at a time. One part at a time: overview, pictures, speech loops and upload as tabs.
 */
export default function MascotPage() {
  return (
    <Shell>
      <MascotBody />
    </Shell>
  );
}

function mascotStats(live: View["live"]) {
  return live ? (
    <Stats
      items={[
        { label: t("mascot.stats.slots"), value: live.slots.length },
        { label: t("mascot.stats.speech"), value: live.speech.length },
        { label: t("mascot.stats.files"), value: live.files.length },
        { label: t("mascot.stats.size"), value: `${Math.round(live.bytes / 1024)} KB` },
        { label: t("mascot.stats.languages"), value: live.languages.join(", ") || "—" },
      ]}
    />
  ) : (
    <p className="text-sm text-slate-500">{t("mascot.none")}</p>
  );
}

function MascotBody() {
  const { data, error, busy, act, reload } = useData(load);
  // Changing anything is the platform administrators' alone.
  const admin = useMay("mascot");
  const [tab, setTab] = useTab(TABS);
  const ask = useConfirm();
  if (!data)
    return (
      <>
        <Title title={t("mascot.title")} intro={t("mascot.intro")} />
        <Alert text={error} />
      </>
    );
  const live = data.live;
  async function removeSet() {
    if (!(await ask.confirm({ title: t("mascot.remove"), body: t("mascot.confirmRemove"), danger: true }))) return;
    void act(() => api("/mascot", undefined, "DELETE"));
  }
  return (
    <>
      <Title title={t("mascot.title")} intro={t("mascot.intro")} meta={data.mascot?.name} />
      <Alert text={error} />
      {ask.element}
      <Tabs tabs={TABS} value={tab} onPick={setTab} label={(k) => t(`mascot.tabs.${k}`)} />

      {tab === "overview" && (
        <Panel id="overview">
          {mascotStats(live)}
          {data.pending?.draft && admin && (
            <p className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {t("mascot.pendingDraft")}
              <button
                type="button"
                className={quiet}
                disabled={busy}
                onClick={() => void act(() => api("/mascot/draft", undefined, "DELETE"))}
              >
                {t("mascot.dropDraft")}
              </button>
            </p>
          )}
          <div className="space-y-2">
            {(data.mascot || admin) && <Names view={data} admin={admin} reload={reload} />}
            {data.mascot && <About key={live?.version ?? "none"} view={data} admin={admin} busy={busy} act={act} />}
          </div>
          {live && admin && (
            <div className="border-t border-slate-200 pt-3">
              <button type="button" className={danger} disabled={busy} onClick={() => void removeSet()}>
                {t("mascot.remove")}
              </button>
            </div>
          )}
        </Panel>
      )}
      {tab === "pictures" && (
        <Panel id="pictures">
          {data.mascot ? (
            <Slots view={data} admin={admin} busy={busy} act={act} reload={reload} />
          ) : (
            <p className="text-sm text-slate-500">{t("mascot.namesFirst")}</p>
          )}
        </Panel>
      )}
      {/* Only on its tab: the loops play by themselves, so they are there only while seen. */}
      {tab === "speech" && (
        <Panel id="speech">
          {data.mascot ? (
            <Speech view={data} admin={admin} busy={busy} act={act} reload={reload} />
          ) : (
            <p className="text-sm text-slate-500">{t("mascot.namesFirst")}</p>
          )}
        </Panel>
      )}
      {/* Kept while another tab is open: an upload on its way goes on and still shows its progress. */}
      <div hidden={tab !== "upload"}>
        <Panel id="upload">
          <Upload view={data} admin={admin} reload={reload} />
          {data.mascot && admin && <Folder view={data} reload={reload} />}
        </Panel>
      </div>
    </>
  );
}

/** Upload one manifest file and report when the complete set has gone live. */
async function uploadFile(name: string, file: File | undefined, setLive: (value: boolean) => void): Promise<Outcome> {
  if (!file) return { name, ok: false, message: t("mascot.missingFile") };
  try {
    const res = await fetch(`/api/mascot/files/${encodeURIComponent(name)}`, {
      method: "PUT",
      body: file,
      headers: { "content-type": "application/octet-stream" },
      credentials: "same-origin",
      cache: "no-store",
    });
    // swallow-ok: an answer without a JSON body; its status says what failed
    const body = (await res.json().catch(() => null)) as {
      error?: string;
      message?: string;
      live?: boolean;
    } | null;
    if (body?.live) setLive(true);
    return res.ok
      ? { name, ok: true }
      : { name, ok: false, message: body?.message ?? errorText(body?.error ?? "error") };
  } catch {
    return { name, ok: false, message: errorText("network") };
  }
}

/** A whole set: manifest.json from the build script, then every file it names. */
function Upload({ view, admin, reload }: { view: View; admin: boolean; reload: () => Promise<unknown> }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [total, setTotal] = useState(0);
  const [sending, setSending] = useState(false);
  const [live, setLive] = useState(false);

  async function sendSet(list: FileList) {
    setProblem(null);
    setOutcomes([]);
    setLive(false);
    const files = new Map<string, File>();
    for (const f of Array.from(list)) files.set(f.name, f);
    const manifestFile = files.get("manifest.json");
    if (!manifestFile) return setProblem(t("mascot.noManifest"));
    let manifest: { files?: ManifestFile[] };
    try {
      manifest = JSON.parse(await manifestFile.text()) as { files?: ManifestFile[] };
    } catch {
      return setProblem(t("mascot.badManifest"));
    }
    setSending(true);
    try {
      // The manifest first: the API checks it and waits for its files.
      try {
        await api("/mascot/manifest", manifest);
      } catch (err) {
        return setProblem(err instanceof ApiError ? (err.detail ?? errorText(err.code)) : errorText("error"));
      }
      const names = (manifest.files ?? []).map((f) => f.path);
      setTotal(names.length);
      for (const name of names) {
        const outcome = await uploadFile(name, files.get(name), setLive);
        setOutcomes((o) => [...o, outcome]);
      }
    } finally {
      setSending(false);
      await reload();
    }
  }

  const failed = outcomes.filter((o) => !o.ok);
  return (
    <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
      <h2 className="font-semibold">{t("mascot.upload")}</h2>
      <More text={t("mascot.uploadHint")} />
      {view.pending && !view.pending.draft && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
          {t("mascot.pending", { present: view.pending.present, files: view.pending.files })}
        </p>
      )}
      {admin ? (
        <FolderPicker label={t("mascot.chooseFolder")} disabled={sending} onPick={(l) => void sendSet(l)} />
      ) : (
        <p className="text-slate-500">{t("mascot.adminsOnly")}</p>
      )}
      <Alert text={problem} />
      {total > 0 && (
        <div className="space-y-1" aria-live="polite">
          <p className="font-medium">{t("mascot.progress", { done: outcomes.length, total })}</p>
          <progress className="w-full" max={total} value={outcomes.length} />
          {live && <p className="text-emerald-700">{t("mascot.nowLive")}</p>}
          <Failures list={failed} />
        </div>
      )}
    </section>
  );
}
