"use client";

/**
 * The organisation mascots page: the list of sets, one set in a pop-up, its parts as tabs. The block lines and
 * the block and lift pop-ups are a part of their own beside it; the data's shape is in model.ts.
 */
import { useCallback, useState, type ReactNode } from "react";
import { Dialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { Count } from "@/components/parts";
import { Alert, card, quiet, Shell, Title, useData, when, useMay } from "@/components/shell";
import { Panel, Tabs, useLocalTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { BlockForm, BlockLine, LiftForm } from "./blocks";
import { type BlockView, type Detail, type Listed, type Rights, type Target } from "./model";

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  de: "German",
  fr: "French",
  es: "Spanish",
  it: "Italian",
  et: "Estonian",
};
const kb = (bytes: number) => Math.round(bytes / 1024);
const fileUrl = (d: Detail, name: string) =>
  `/api/organisation-mascots/${d.organisation.id}/files/${d.live!.version}/${encodeURIComponent(name)}`;
const rightsText = (r: Rights | null) =>
  r ? t("orgMascots.rightsBy", { name: r.name || t("orgMascots.rightsUnknown"), at: when(r.at) }) : "—";

/**
 * Organisations' own mascots (the portal's ADR 0370): the list, one set's preview, and blocking with
 * a reason and lifting with a note (the portal's ADR 0375). Nothing of a set is removed or changed.
 * The table is the summary; "Open" shows a set in a pop-up over it.
 */
export default function OrganisationMascotsPage() {
  return (
    <Shell>
      <Body />
    </Shell>
  );
}

function Body() {
  const load = useCallback(() => api<{ organisations: Listed[] }>("/organisation-mascots"), []);
  const { data, error, reload } = useData(load);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <Title title={t("orgMascots.title")} intro={t("orgMascots.intro")} />
      <Alert text={error} />
      {data && !data.organisations.length && <p className="text-sm text-slate-500">{t("orgMascots.none")}</p>}
      {data && data.organisations.length > 0 && (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs text-slate-500">
              <tr>
                {(["organisation", "choice", "shown", "set", "size", "rights", "updated"] as const).map((k) => (
                  <th key={k} className="px-3 py-2 font-medium">
                    {t(`orgMascots.${k}`)}
                  </th>
                ))}
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {data.organisations.map((o) => (
                <tr
                  key={o.id}
                  className={`border-b border-slate-100 last:border-0 align-top ${open === o.id ? "bg-teal-50/60" : ""}`}
                >
                  <td className="px-3 py-2 font-medium">{o.organisation}</td>
                  <td className="px-3 py-2">
                    {t(`orgMascots.choices.${o.choice}`)}
                    {o.choice === "own" && !o.feature && (
                      <span className="block text-xs text-amber-700">{t("orgMascots.noFeature")}</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {t(`orgMascots.choices.${o.shown}`)}
                    {o.blocked.set && <span className="block text-xs text-red-700">{t("orgMascots.listBlocked")}</span>}
                    {o.blocked.parts > 0 && (
                      <span className="block text-xs text-red-700">
                        {t("orgMascots.listParts", { n: o.blocked.parts })}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {o.set ? o.set.name : <span className="text-slate-500">{t("orgMascots.noSet")}</span>}
                    {o.set?.draft && <span className="block text-xs text-slate-500">{t("orgMascots.draftOpen")}</span>}
                  </td>
                  <td className="px-3 py-2">
                    {o.set ? t("orgMascots.sizeOf", { files: o.set.files, kb: kb(o.set.bytes) }) : "—"}
                  </td>
                  <td className="px-3 py-2">{rightsText(o.set?.rights ?? null)}</td>
                  <td className="px-3 py-2">{when(o.set?.updatedAt)}</td>
                  <td className="px-3 py-2 text-right">
                    {(o.set || o.blocked.set || o.blocked.parts > 0) && (
                      <button type="button" className={`${quiet} px-2 py-1 text-xs`} onClick={() => setOpen(o.id)}>
                        {t("orgMascots.open")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <SetDialog key={open} id={open} onClose={() => setOpen(null)} changed={reload} />}
    </>
  );
}

/** The pop-up of one organisation's set: its name and size in the header, the parts inside. */
function SetDialog({ id, onClose, changed }: { id: string; onClose: () => void; changed: () => Promise<unknown> }) {
  const load = useCallback(() => api<Detail>(`/organisation-mascots/${id}`), [id]);
  const { data, setData, error } = useData(load);
  const live = data?.live;
  return (
    <Dialog
      open
      onClose={onClose}
      size="full"
      title={
        data
          ? t("orgMascots.detail", { organisation: data.organisation.name, name: data.set?.name ?? "—" })
          : t("orgMascots.title")
      }
      description={
        data?.set && (
          <>
            {t("orgMascots.names", { name: data.set.name, spoken: data.set.spokenName })} · {t("orgMascots.rights")}:{" "}
            {rightsText(data.set.rights)}
            {live && (
              <>
                {" "}
                · {t("orgMascots.version", { version: live.version })} ·{" "}
                {t("orgMascots.sizeOf", { files: live.files, kb: kb(live.bytes) })}
              </>
            )}
          </>
        )
      }
    >
      <Alert text={error} />
      {data && <OrganisationSet data={data} setData={setData} changed={changed} />}
    </Dialog>
  );
}

const TABS = ["pictures", "speech", "about", "blocks"] as const;

/**
 * One organisation's live set, in the pop-up: names, then the pictures by group, the speech loops,
 * the About texts and the blocks as tabs. Blocking and lifting open their own pop-ups.
 */
function OrganisationSet({
  data,
  setData,
  changed,
}: {
  data: Detail;
  setData: (d: Detail) => void;
  changed: () => Promise<unknown>;
}) {
  const id = data.organisation.id;
  const admin = useMay("orgMascots");
  const [target, setTarget] = useState<Target | null>(null);
  const [lifting, setLifting] = useState<BlockView | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const live = data.live;
  const [tab, setTab] = useLocalTab(TABS, live ? "pictures" : "blocks");
  const blockable = admin && !!data.set;
  const setBlock = data.blocks.inForce.find((b) => b.part === "set");
  const pick = (x: Target) => {
    setDone(null);
    setLifting(null);
    setTarget(x);
  };
  const changedView = async (view: Detail, message: string) => {
    setData(view);
    setTarget(null);
    setLifting(null);
    setDone(message);
    await changed();
  };
  const nothing = !live && <p className="text-slate-500">{t("orgMascots.noLive")}</p>;
  const lift = (b: BlockView) => {
    setDone(null);
    setTarget(null);
    setLifting(b);
  };

  return (
    <section className="space-y-4 text-sm" aria-label={data.organisation.name}>
      {done && (
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-emerald-800">
          {done}
        </p>
      )}
      {data.set?.draft && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
          {t("orgMascots.draftHint", { slots: data.set.draft.slots.join(", ") || "—" })}
        </p>
      )}
      {!admin && data.set && <p className="text-slate-500">{t("orgMascots.readOnly")}</p>}
      {blockable && !setBlock && (
        <div>
          <button type="button" className={quiet} onClick={() => pick({ part: "set" })}>
            {t("orgMascots.blockSet")}
          </button>
        </div>
      )}

      <Tabs
        prefix="orgm-"
        tabs={TABS}
        value={tab}
        onPick={setTab}
        label={(k) => t(`orgMascots.tabs.${k}`)}
        badge={(k) => (k === "blocks" ? <Count n={data.blocks.inForce.length} warn /> : null)}
      />

      {tab === "pictures" && <PicturesPanel data={data} blockable={blockable} pick={pick} nothing={nothing} />}

      {/* Only on its tab: the loops play by themselves. */}
      {tab === "speech" && <SpeechPanel data={data} blockable={blockable} pick={pick} nothing={nothing} />}

      {tab === "about" && <AboutPanel data={data} nothing={nothing} />}

      {tab === "blocks" && <BlocksPanel data={data} admin={admin} lift={lift} />}

      {blockable && (
        <BlockForm
          id={id}
          target={target}
          close={() => setTarget(null)}
          blocked={(view, ref) => changedView(view, t("orgMascots.blocked", { ref }))}
        />
      )}
      {admin && (
        <LiftForm
          id={id}
          block={lifting}
          close={() => setLifting(null)}
          lifted={(view) => changedView(view, t("orgMascots.lifted"))}
        />
      )}
    </section>
  );
}

/** A tab of the live set: the set, whether its parts can be blocked, and what it shows without one. */
interface LiveTabProps {
  data: Detail;
  blockable: boolean;
  pick: (x: Target) => void;
  nothing: ReactNode;
}

/** The pictures tab: the live set's slots by group, each with its block or a button to block it. */
function PicturesPanel({ data, blockable, pick, nothing }: LiveTabProps) {
  const live = data.live;
  return (
    <Panel prefix="orgm-" id="pictures">
      {nothing}
      {live && !live.slots.length && <p className="text-slate-500">{t("ui.none")}</p>}
      {live &&
        [...data.groups, "other"].map((group) => {
          const slots = live.slots.filter((s) => s.group === group);
          if (!slots.length) return null;
          return (
            <div key={group} className="space-y-2">
              <h4 className="text-xs font-medium text-slate-500">{t(`orgMascots.groups.${group}` as MessageKey)}</h4>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-3">
                {slots.map((s) => (
                  <li key={s.slot} className="flex flex-col gap-1 rounded-lg border border-slate-200 p-2 text-center">
                    {s.thumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={fileUrl(data, s.thumbnail)}
                        alt={s.alt.en ?? ""}
                        loading="lazy"
                        className="mx-auto size-20 object-contain"
                      />
                    ) : (
                      <span className="mx-auto size-20 rounded-lg bg-slate-50" />
                    )}
                    <code className="block truncate text-xs text-slate-500" title={s.slot}>
                      {s.slot}
                    </code>
                    {s.alt.en && (
                      <span className="line-clamp-2 text-xs text-slate-600" title={s.alt.en}>
                        {s.alt.en}
                      </span>
                    )}
                    {s.block && <span className="text-xs font-medium text-red-700">{t("orgMascots.blockedTag")}</span>}
                    {blockable && !s.block && (
                      <button
                        type="button"
                        className={`${quiet} px-2 py-1 text-xs`}
                        onClick={() => pick({ part: "slot", key: s.slot })}
                      >
                        {t("orgMascots.blockSlot")}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
    </Panel>
  );
}

/** The speech tab: the live set's loops, each playing by itself, with its block or a button to block it. */
function SpeechPanel({ data, blockable, pick, nothing }: LiveTabProps) {
  const live = data.live;
  return (
    <Panel prefix="orgm-" id="speech">
      {nothing}
      {live && !live.speech.length && <p className="text-slate-500">{t("ui.none")}</p>}
      {live && live.speech.length > 0 && (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
          {live.speech.map((v) => (
            <li key={v.variant} className="flex flex-col gap-1 rounded-lg border border-slate-200 p-2 text-center">
              {v.webm ? (
                <video
                  src={fileUrl(data, v.webm)}
                  muted
                  loop
                  autoPlay
                  playsInline
                  className="mx-auto size-24 object-contain"
                  aria-hidden="true"
                />
              ) : (
                <span className="mx-auto size-24 rounded-lg bg-slate-50" />
              )}
              <code className="block text-xs text-slate-500">{v.variant}</code>
              <span className="text-xs text-slate-500">{t("orgMascots.frames", { frames: v.frames })}</span>
              {v.block && <span className="text-xs font-medium text-red-700">{t("orgMascots.blockedTag")}</span>}
              {blockable && !v.block && (
                <button
                  type="button"
                  className={`${quiet} px-2 py-1 text-xs`}
                  onClick={() => pick({ part: "speech", key: v.variant })}
                >
                  {t("orgMascots.blockSlot")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** The About tab: the live set's About texts per language. */
function AboutPanel({ data, nothing }: { data: Detail; nothing: ReactNode }) {
  const live = data.live;
  return (
    <Panel prefix="orgm-" id="about">
      {nothing}
      {live &&
        (Object.keys(live.about).length ? (
          <dl className="space-y-2">
            {Object.entries(live.about).map(([l, text]) => (
              <div key={l}>
                <dt className="text-xs font-medium text-slate-500">{LANGUAGE_NAMES[l] ?? l}</dt>
                <dd className="whitespace-pre-line" lang={l}>
                  {text}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-slate-500">{t("orgMascots.noAbout")}</p>
        ))}
    </Panel>
  );
}

/** The blocks tab: the blocks in force (with lifting for those who may) and the earlier ones. */
function BlocksPanel({ data, admin, lift }: { data: Detail; admin: boolean; lift: (b: BlockView) => void }) {
  return (
    <Panel prefix="orgm-" id="blocks">
      {data.blocks.inForce.length > 0 && <h3 className="font-medium">{t("orgMascots.blocks")}</h3>}
      {!data.blocks.inForce.length && !data.blocks.history.length && (
        <p className="text-slate-500">{t("orgMascots.noBlocks")}</p>
      )}
      {data.blocks.inForce.map((b) => (
        <BlockLine key={b.id} block={b}>
          {admin && (
            <button type="button" className={`${quiet} px-2 py-1 text-xs`} onClick={() => lift(b)}>
              {t("orgMascots.lift")}
            </button>
          )}
        </BlockLine>
      ))}
      {data.blocks.history.length > 0 && (
        <Fold title={t("orgMascots.history")} meta={String(data.blocks.history.length)}>
          {data.blocks.history.map((b) => (
            <BlockLine key={b.id} block={b} />
          ))}
        </Fold>
      )}
    </Panel>
  );
}
