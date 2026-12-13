"use client";

// Lab → Images: the platform's lab images, their versions, the nodes they run on and their security builds.

import { useEffect, useState } from "react";
import { Alert, button, heading, number, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { useConfirm, useDialog } from "@/components/dialog";
import { Count, More, Rows, SummaryRow } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { BaseOffers } from "./base-offers";
import { RunningCourses } from "./courses";
import { NewImageDialog, VersionDialog } from "./dialogs";
import { NodesTable, ProxyRow } from "./nodes-table";
import { ImageSecurityBuilds } from "./security-builds";
import type { Image, Images, LabNode } from "./types";

/*
 * The image builder (plan "Lab-Knoten einfach", step K3; the portal's ADR 0493). Lab images are
 * descriptions here (a recipe's files and its smoke test, a version never changed afterwards); a node
 * builds the version chosen for it, tests it under gVisor and runs it once that passed. Templates are
 * what the portal's update read from its checkout: an image takes a newer one only when someone says so.
 */

const TABS = ["images", "templates", "proxies", "courses"] as const;
const load = () => api<Images>("/lab/images");
const kb = (bytes: number) => number.format(Math.max(1, Math.round(bytes / 1024)));

export default function LabImagesPage() {
  return (
    <Shell>
      <ImagesBody />
    </Shell>
  );
}

/** Reads again every 10 seconds while a build waits or runs and the page is in view. */
function usePoll(data: Images | null, reload: () => Promise<unknown>) {
  const open = !!data?.images.some((i) => i.nodes.some((n) => n.state === "waiting" || n.state === "building"));
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, 10_000);
    return () => clearInterval(timer);
  }, [open, reload]);
}

function ImagesBody() {
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("labImages");
  const [tab, setTab] = useTab(TABS);
  const [open, setOpen] = useState<string | null>(null);
  const make = useDialog<{ template?: string }>();
  const edit = useDialog<{ image: Image; from: number | null }>();
  usePoll(data, reload);

  if (!data)
    return (
      <>
        <Title title={t("labImages.title")} />
        <Alert text={error} />
      </>
    );
  const withImage = new Set(data.images.map((i) => i.templateKey).filter(Boolean));
  return (
    <>
      <Title
        title={t("labImages.title")}
        intro={t("labImages.intro")}
        actions={
          <button type="button" className={button} disabled={!write} onClick={() => make.show({})}>
            {t("labImages.new")}
          </button>
        }
      />
      <Alert text={error} />
      <Tabs
        tabs={TABS}
        value={tab}
        onPick={setTab}
        label={(k) => t(`labImages.tabs.${k}`)}
        badge={(k) =>
          k === "images" ? (
            <Count n={data.images.filter((i) => i.nodes.some((n) => n.state === "failed")).length || null} warn />
          ) : k === "templates" ? (
            <Count n={data.images.filter((i) => i.templateNewer && !i.archivedAt).length || null} warn />
          ) : null
        }
      />

      {tab === "images" && (
        <Panel id="images">
          <BaseOffers write={write} onTaken={() => void reload()} />
          <Rows empty={t("labImages.none")}>
            {data.images.map((i) => (
              <ImageRow
                key={i.id}
                image={i}
                nodes={data.nodes}
                open={open === i.id}
                onOpen={() => setOpen(open === i.id ? null : i.id)}
                write={write}
                busy={busy}
                act={act}
                reload={reload}
                onEdit={(from) => edit.show({ image: i, from })}
              />
            ))}
          </Rows>
        </Panel>
      )}

      {tab === "templates" && (
        <Panel id="templates">
          <h2 className={`${heading} mb-0`}>{t("labImages.templates.title")}</h2>
          <More text={t("labImages.templates.hint")} />
          <Rows empty={t("labImages.templates.none")}>
            {data.templates.map((tpl) => (
              <SummaryRow
                key={tpl.key}
                title={tpl.key}
                meta={t("labImages.templates.meta", {
                  hash: tpl.recipeHash,
                  kb: kb(tpl.sizeBytes),
                  at: when(tpl.seenAt),
                })}
                aside={
                  !withImage.has(tpl.key) && (
                    <button
                      type="button"
                      className={quiet}
                      disabled={!write}
                      onClick={() => make.show({ template: tpl.key })}
                    >
                      {t("labImages.templates.make")}
                    </button>
                  )
                }
              />
            ))}
          </Rows>
        </Panel>
      )}

      {tab === "proxies" && (
        <Panel id="proxies">
          <h2 className={`${heading} mb-0`}>{t("labImages.proxies.title")}</h2>
          <More text={t("labImages.proxies.hint")} />
          <Rows empty={t("labImages.proxies.none")}>
            {data.nodes.map((n) => (
              <ProxyRow key={n.id} node={n} write={write} busy={busy} act={act} />
            ))}
          </Rows>
        </Panel>
      )}

      {tab === "courses" && (
        <Panel id="courses">
          <RunningCourses write={write} />
        </Panel>
      )}

      <NewImageDialog
        key={make.open ? `new-${make.value?.template ?? ""}` : "new"}
        dialog={make}
        data={data}
        write={write}
        reload={reload}
        onMade={(id) => setOpen(id)}
      />
      <VersionDialog
        key={edit.open ? `version-${edit.value?.image.id}-${edit.value?.from ?? "none"}` : "version"}
        dialog={edit}
        write={write}
        reload={reload}
      />
    </>
  );
}

function ImageRow({
  image: i,
  nodes,
  open,
  onOpen,
  write,
  busy,
  act,
  reload,
  onEdit,
}: {
  image: Image;
  nodes: LabNode[];
  open: boolean;
  onOpen: () => void;
  write: boolean;
  busy: boolean;
  act: (fn: () => Promise<unknown>) => Promise<unknown>;
  reload: () => Promise<unknown>;
  onEdit: (from: number | null) => void;
}) {
  const ask = useConfirm();
  const latest = i.versions[0];
  const active = i.nodes.filter((n) => n.state === "active").length;
  const failed = i.nodes.filter((n) => n.state === "failed").length;
  const archived = !!i.archivedAt;
  async function archive() {
    if (
      !archived &&
      !(await ask.confirm({
        title: t("labImages.archive"),
        body: t("labImages.archiveConfirm", { key: i.key }),
        confirmLabel: t("labImages.archive"),
      }))
    )
      return;
    void act(() => api(`/lab/images/${i.id}/archive`, { archived: !archived }));
  }
  return (
    <SummaryRow
      title={i.title === i.key ? i.key : `${i.title} (${i.key})`}
      selected={open}
      onOpen={onOpen}
      badges={
        <>
          {latest && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">v{latest.number}</span>}
          {i.templateNewer && !archived && (
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
              {t("labImages.templateNewer")}
            </span>
          )}
          {failed > 0 && (
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
              {t("labImages.failedOn", { n: failed })}
            </span>
          )}
          {archived && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{t("labImages.archived")}</span>}
        </>
      }
      meta={t("labImages.rowMeta", { active, nodes: i.nodes.length })}
    >
      {open && (
        <>
          {ask.element}
          <div className="flex flex-wrap gap-2">
            {!archived && (
              <button
                type="button"
                className={quiet}
                disabled={!write || busy}
                onClick={() => onEdit(latest?.number ?? null)}
              >
                {t("labImages.newVersion")}
              </button>
            )}
            {i.templateNewer && !archived && (
              <button
                type="button"
                className={quiet}
                disabled={!write || busy}
                onClick={() => void act(() => api(`/lab/images/${i.id}/take-template`, {}))}
              >
                {t("labImages.takeTemplate")}
              </button>
            )}
            <button type="button" className={quiet} disabled={!write || busy} onClick={() => void archive()}>
              {archived ? t("labImages.unarchive") : t("labImages.archive")}
            </button>
          </div>
          <NodesTable image={i} nodes={nodes} write={write && !archived} busy={busy} act={act} />
          <ImageSecurityBuilds image={i} write={write} onChanged={reload} />
          <details className="text-sm">
            <summary className="cursor-pointer text-slate-600">
              {t("labImages.versions", { n: i.versions.length })}
            </summary>
            <ul className="mt-1 space-y-1">
              {i.versions.map((v) => (
                <li key={v.number} className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-medium">v{v.number}</span>
                  <span className="font-mono">{v.recipeHash}</span>
                  <span>{t("labImages.kb", { kb: kb(v.sizeBytes) })}</span>
                  <span>{when(v.createdAt)}</span>
                  {v.fromTemplateHash && <span className="text-slate-500">{t("labImages.fromTemplate")}</span>}
                  <button type="button" className={quiet} onClick={() => onEdit(v.number)}>
                    {archived ? t("labImages.show") : t("labImages.basedOn")}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </SummaryRow>
  );
}
