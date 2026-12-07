"use client";

/** Material catalogue entries, their translations, pictures and link previews. */

import {
  type SetStateAction,
  type Dispatch,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { Alert, button, field, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { Dialog, useConfirm, useDialog } from "@/components/dialog";
import { ListToolbar, Rows, SummaryRow } from "@/components/parts";
import { api, ApiError } from "@/lib/api";
import { errorText, t, type MessageKey } from "@/lib/i18n";
import { runJob } from "@/lib/jobs";
import { base64Of, fromFound, pictureProblem, PICTURE_TYPES, type Found } from "@/lib/material";

const CATEGORIES = [
  "paper",
  "writing",
  "painting",
  "crafting",
  "modelling",
  "textile",
  "office",
  "tech",
  "safety",
  "other",
] as const;
const LANGUAGES = ["en", "de", "fr", "es", "it", "et"] as const;
type Words = Record<(typeof LANGUAGES)[number], string>;
interface Entry {
  id: string;
  category: string;
  names: Words;
  units: Words;
  unitPriceCents: number | null;
  link: string | null;
  picture: string | null;
  archived: boolean;
  pictureQueued: boolean;
  pictureError: string | null;
  updatedAt: string;
}
const load = () => api<{ entries: Entry[]; picturesPossible: boolean }>("/material-standard");
const nameOf = (e: Entry) => e.names.en || LANGUAGES.map((l) => e.names[l]).find(Boolean) || "—";

/**
 * The platform's standard material list that organisations take things from: one row per thing,
 * adding and changing in a dialog.
 */
export default function MaterialPage() {
  return (
    <Shell>
      <MaterialBody />
    </Shell>
  );
}

function MaterialBody() {
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("material");
  const [filter, setFilter] = useState("");
  const [archived, setArchived] = useState(false);
  // The thing open in the form's dialog: "new" for a new one.
  const editing = useDialog<Entry | "new">();
  const [queued, setQueued] = useState<number | null>(null);
  const ask = useConfirm();

  const queue = async (body: object) => {
    if (!(await ask.confirm({ title: t("material.makePicture"), body: <p>{t("material.makeConfirm")}</p> }))) return;
    setQueued(null);
    const r = await act(() =>
      api<{ queued: number }>("/material-standard/pictures/generate", { ...body, confirm: true }),
    );
    if (r) setQueued(r.queued);
  };

  if (!data)
    return (
      <>
        <Title title={t("material.title")} />
        <Alert text={error} />
      </>
    );
  const shown = data.entries.filter(
    (e) =>
      (archived || !e.archived) &&
      (!filter || Object.values(e.names).join(" ").toLowerCase().includes(filter.toLowerCase())),
  );
  const entry = editing.value === "new" ? undefined : (editing.value ?? undefined);
  return (
    <>
      {/* The picture hint is the intro's "more". */}
      <Title title={t("material.title")} intro={`${t("material.intro")} ${t("material.pictureHint")}`} />
      <Alert text={error} />
      {ask.element}
      {queued !== null && (
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          {t("material.queued", { count: queued })}
        </p>
      )}
      {!data.picturesPossible && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{t("material.noOpenAi")}</p>
      )}
      <ListToolbar
        search={{ value: filter, onChange: setFilter, placeholder: t("material.search") }}
        filters={
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
            {t("material.showArchived")}
          </label>
        }
        add={{ label: t("material.add"), onClick: () => editing.show("new"), disabled: !write || busy }}
      >
        <button
          type="button"
          className={quiet}
          disabled={!write || busy || !data.picturesPossible}
          onClick={() => void queue({ missing: true })}
        >
          {t("material.makeMissing")}
        </button>
      </ListToolbar>
      <Rows empty={t("material.none")}>
        {shown.map((e) => (
          <SummaryRow
            key={e.id}
            title={<span className={e.archived ? "opacity-60" : ""}>{nameOf(e)}</span>}
            badges={
              <>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                  {t(`material.categories.${e.category}` as MessageKey)}
                </span>
                {e.archived && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500">
                    {t("material.archived")}
                  </span>
                )}
              </>
            }
            meta={[
              e.unitPriceCents !== null
                ? `${(e.unitPriceCents / 100).toFixed(2)} €${e.units.en ? ` / ${e.units.en}` : ""}`
                : null,
              e.pictureQueued
                ? t("material.pictureQueued")
                : e.pictureError
                  ? t("material.pictureError", { error: e.pictureError })
                  : !e.picture
                    ? t("material.pictureNone")
                    : e.picture.split("/")[1]?.startsWith("ai-")
                      ? t("material.pictureAi")
                      : t("material.pictureOwn"),
              when(e.updatedAt),
            ]
              .filter(Boolean)
              .join(" · ")}
            aside={
              <>
                <button type="button" className={quiet} disabled={!write || busy} onClick={() => editing.show(e)}>
                  {t("material.edit")}
                </button>
                <button
                  type="button"
                  className={quiet}
                  disabled={!write || busy}
                  onClick={() =>
                    void act(() => api(`/material-standard/${e.id}`, undefined, "PATCH", { archived: !e.archived }))
                  }
                >
                  {t(e.archived ? "material.restore" : "material.archive")}
                </button>
                {!e.archived && (
                  <button
                    type="button"
                    className={quiet}
                    disabled={!write || busy || !data.picturesPossible || e.pictureQueued}
                    onClick={() => void queue({ ids: [e.id] })}
                  >
                    {t("material.makePicture")}
                  </button>
                )}
                {e.link && (
                  <a className="text-slate-600 underline" href={e.link} target="_blank" rel="noreferrer noopener">
                    {t("material.link")}
                  </a>
                )}
              </>
            }
          />
        ))}
      </Rows>
      <EntryDialog
        open={editing.open}
        entry={entry}
        onClose={editing.close}
        onSave={async (body) => {
          if (entry) await api(`/material-standard/${entry.id}`, undefined, "PUT", body);
          else await api("/material-standard", body);
          await reload();
          editing.close();
        }}
      />
    </>
  );
}

/**
 * A thing's form. Its picture is uploaded to the portal (a platform job) and saved with the form; a
 * shop's page can be read by the portal and what it found taken into the form. Pictures show as text
 * only: the console's pages load images from their own host alone, not from the portal's.
 * It opens in a dialog, for a new thing or one to change; a failed save shows in it.
 */
function EntryDialog({
  open,
  entry,
  onSave,
  onClose,
}: {
  open: boolean;
  entry?: Entry;
  onSave: (body: object) => Promise<void>;
  onClose: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [picture, setPicture] = useState<string | null>(entry?.picture ?? null);
  const [working, setWorking] = useState<"upload" | "link" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const failed = (err: unknown) => setProblem(errorText(err instanceof ApiError ? err.code : "error"));
  // Each opening starts from the saved thing (the fields themselves are only there while it is open).
  useEffect(() => {
    if (!open) return;
    setPicture(entry?.picture ?? null);
    setFound(null);
    setProblem(null);
    setDirty(false);
  }, [open, entry?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setProblem(null);
    const wrong = pictureProblem(file);
    if (wrong) return setProblem(errorText(wrong));
    setWorking("upload");
    try {
      const { result } = await runJob<{ picture: string }>("/material-standard/pictures", {
        contentType: file.type,
        file: await base64Of(file),
      });
      setPicture(result.picture);
    } catch (err) {
      failed(err);
    } finally {
      setWorking(null);
    }
  }

  async function read() {
    const link = (form.current?.elements.namedItem("link") as HTMLInputElement | null)?.value.trim() ?? "";
    if (!/^https?:\/\//.test(link)) return setProblem(errorText("kit_source_address"));
    setProblem(null);
    setFound(null);
    setWorking("link");
    try {
      setFound((await runJob<{ found: Found }>("/material-standard/from-link", { url: link })).result.found);
    } catch (err) {
      failed(err);
    } finally {
      setWorking(null);
    }
  }

  /** Takes what the shop's page showed into the form's fields; the English name only when it is empty. */
  function take(f: Found) {
    const el = (name: string) => form.current?.elements.namedItem(name) as HTMLInputElement | null;
    const values = fromFound(f, { nameEn: el("names.en")?.value ?? "" });
    if (el("link")) el("link")!.value = values.link;
    if (values.nameEn !== undefined && el("names.en")) el("names.en")!.value = values.nameEn;
    if (values.price !== undefined && el("price")) el("price")!.value = values.price;
    if (values.picture) setPicture(values.picture);
    setFound(null);
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const words = (prefix: string) =>
      Object.fromEntries(LANGUAGES.map((l) => [l, String(f.get(`${prefix}.${l}`) ?? "").trim()]));
    const price = String(f.get("price") ?? "").trim();
    const link = String(f.get("link") ?? "").trim();
    setBusy(true);
    setProblem(null);
    try {
      await onSave({
        category: String(f.get("category")),
        names: words("names"),
        units: words("units"),
        unitPriceCents: price ? Math.round(Number(price) * 100) : null,
        link: link || null,
        picture,
      });
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={entry ? `${t("material.edit")}: ${nameOf(entry)}` : t("material.add")}
      size="lg"
      dirty={dirty || picture !== (entry?.picture ?? null)}
      footer={
        <>
          <button type="button" className={quiet} onClick={onClose}>
            {t("material.cancel")}
          </button>
          <button type="submit" form={id} className={button} disabled={busy || working !== null}>
            {busy ? t("ui.saving") : t("material.save")}
          </button>
        </>
      }
    >
      <form
        ref={form}
        id={id}
        onSubmit={(e) => void save(e)}
        onInput={() => setDirty(true)}
        onChange={() => setDirty(true)}
        className="grid gap-3 text-sm"
      >
        <div className="flex flex-wrap gap-3">
          <label className="grid gap-1">
            {t("material.category")}
            <select name="category" className={field} defaultValue={entry?.category ?? "other"}>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(`material.categories.${c}` as MessageKey)}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            {t("material.price")}
            <input
              className={`${field} w-32`}
              name="price"
              type="number"
              min={0}
              step={0.01}
              defaultValue={entry?.unitPriceCents != null ? (entry.unitPriceCents / 100).toFixed(2) : ""}
            />
          </label>
          <label className="grid flex-1 gap-1">
            {t("material.link")}
            <input className={field} name="link" type="url" maxLength={2000} defaultValue={entry?.link ?? ""} />
          </label>
          <button
            type="button"
            className={`${quiet} self-end`}
            disabled={busy || working !== null}
            onClick={() => void read()}
          >
            {t("material.readLink")}
          </button>
        </div>
        {working === "link" && (
          <p role="status" className="text-xs text-slate-500">
            {t("material.reading")}
          </p>
        )}
        {found && materialPreview(found, take, setFound)}
        {materialPictureSettings(picture, working, busy, upload, setPicture)}
        {problem && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">
            {problem}
          </p>
        )}
        <div className="grid gap-2 sm:grid-cols-[3rem_1fr_1fr]">
          <span />
          <span className="font-medium">{t("material.names")}</span>
          <span className="font-medium">{t("material.units")}</span>
          {LANGUAGES.map((l) => (
            <div key={l} className="contents">
              <span className="self-center font-mono text-xs uppercase text-slate-500">{l}</span>
              <input
                className={field}
                name={`names.${l}`}
                maxLength={200}
                defaultValue={entry?.names[l] ?? ""}
                aria-label={`${t("material.names")} ${l}`}
              />
              <input
                className={field}
                name={`units.${l}`}
                maxLength={40}
                defaultValue={entry?.units[l] ?? ""}
                aria-label={`${t("material.units")} ${l}`}
              />
            </div>
          ))}
        </div>
      </form>
    </Dialog>
  );
}

function materialPictureSettings(
  picture: string | null,
  working: string | null,
  busy: boolean,
  upload: (e: ChangeEvent<HTMLInputElement>) => Promise<void>,
  setPicture: Dispatch<SetStateAction<string | null>>,
) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span>
        {t("material.picture")}:{" "}
        <span className="text-slate-600">
          {picture
            ? picture.split("/")[1]?.startsWith("ai-")
              ? t("material.pictureAi")
              : t("material.pictureOwn")
            : t("material.pictureNone")}
        </span>
      </span>
      <label className={`${quiet} cursor-pointer`}>
        {working === "upload" ? t("material.uploading") : t("material.upload")}
        <input
          type="file"
          className="sr-only"
          accept={PICTURE_TYPES.join(",")}
          disabled={busy || working !== null}
          onChange={(e) => void upload(e)}
        />
      </label>
      {picture && (
        <button type="button" className={quiet} disabled={busy || working !== null} onClick={() => setPicture(null)}>
          {t("material.removePicture")}
        </button>
      )}
      <span className="text-xs text-slate-500">{t("material.uploadHint")}</span>
    </div>
  );
}

function materialPreview(found: Found, take: (f: Found) => void, setFound: Dispatch<SetStateAction<Found | null>>) {
  return (
    <div role="status" className="space-y-1 rounded-lg bg-slate-50 px-3 py-2">
      <p className="font-medium">{t("material.found", { site: found.site })}</p>
      <p className="text-slate-600">
        {[
          found.title ?? t("material.foundNoTitle"),
          found.priceCents !== null
            ? `${(found.priceCents / 100).toFixed(2)} ${found.currency ?? ""}`.trim()
            : t("material.foundNoPrice"),
          found.picture ? t("material.foundPicture") : t("material.foundNoPicture"),
        ].join(" · ")}
      </p>
      {found.title || found.priceCents !== null || found.picture ? (
        <div className="flex gap-2">
          <button type="button" className={quiet} onClick={() => take(found)}>
            {t("material.take")}
          </button>
          <button type="button" className={quiet} onClick={() => setFound(null)}>
            {t("material.cancel")}
          </button>
        </div>
      ) : (
        <p className="text-xs text-slate-500">{t("material.foundNothing")}</p>
      )}
    </div>
  );
}
