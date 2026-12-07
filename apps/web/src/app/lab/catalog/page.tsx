"use client";

import { useState } from "react";
import { Alert, button, field, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { Count, More, Rows, SummaryRow } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

/*
 * Lab → Catalogue (the portal's ADR 0493 K4c): what new lab environments are made from. The portal's
 * update brings the stock once; from then on it is kept here. Each entry is checked by its kind, and
 * the catalogue must still resolve every base after a change. Environments made before keep theirs.
 */

const KINDS = ["base", "block", "resource", "alias"] as const;
type Kind = (typeof KINDS)[number];
interface Entry {
  kind: Kind;
  key: string;
  position: number;
  data: Record<string, unknown>;
  templateHash: string | null;
  updatedAt: string;
  archivedAt: string | null;
  templateNewer: boolean;
}
interface Catalogue {
  entries: Entry[];
  templatesWithoutEntry: { kind: Kind; key: string }[];
}
type Act = (fn: () => Promise<unknown>) => Promise<unknown>;

const load = () => api<Catalogue>("/lab/catalog");

export default function LabCataloguePage() {
  return (
    <Shell>
      <CatalogueBody />
    </Shell>
  );
}

function CatalogueBody() {
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("labCatalog");
  const [tab, setTab] = useTab(KINDS);
  const edit = useDialog<{ kind: Kind; entry: Entry | null }>();
  if (!data)
    return (
      <>
        <Title title={t("labCatalogue.title")} />
        <Alert text={error} />
      </>
    );
  const offers = (k: Kind) =>
    data.entries.filter((e) => e.kind === k && e.templateNewer && !e.archivedAt).length +
    data.templatesWithoutEntry.filter((x) => x.kind === k).length;
  return (
    <>
      <Title
        title={t("labCatalogue.title")}
        intro={t("labCatalogue.intro")}
        actions={
          <button
            type="button"
            className={button}
            disabled={!write}
            onClick={() => edit.show({ kind: tab, entry: null })}
          >
            {t("labCatalogue.new")}
          </button>
        }
      />
      <Alert text={error} />
      <Tabs
        tabs={KINDS}
        value={tab}
        onPick={setTab}
        label={(k) => t(`labCatalogue.kinds.${k}`)}
        badge={(k) => <Count n={offers(k) || null} warn />}
      />
      <Panel id={tab}>
        <More text={t(`labCatalogue.hints.${tab}`)} />
        <Rows empty={t("labCatalogue.none")}>
          {data.entries
            .filter((e) => e.kind === tab)
            .map((e) => (
              <EntryRow
                key={e.key}
                entry={e}
                write={write}
                busy={busy}
                act={act}
                onEdit={() => edit.show({ kind: tab, entry: e })}
              />
            ))}
        </Rows>
        {data.templatesWithoutEntry.some((x) => x.kind === tab) && (
          <div className="space-y-1">
            <h3 className="text-sm font-medium text-slate-900">{t("labCatalogue.offered")}</h3>
            <ul className="flex flex-wrap gap-2">
              {data.templatesWithoutEntry
                .filter((x) => x.kind === tab)
                .map((x) => (
                  <li key={x.key}>
                    <button
                      type="button"
                      className={quiet}
                      disabled={!write || busy}
                      onClick={() => void act(() => api(`/lab/catalog/${x.kind}/${x.key}/take-template`, {}))}
                    >
                      {t("labCatalogue.addFromTemplate", { key: x.key })}
                    </button>
                  </li>
                ))}
            </ul>
          </div>
        )}
      </Panel>
      <EntryDialog
        key={edit.open ? `${edit.value?.kind}-${edit.value?.entry?.key ?? "new"}` : "closed"}
        dialog={edit}
        write={write}
        reload={reload}
      />
    </>
  );
}

function EntryRow({
  entry: e,
  write,
  busy,
  act,
  onEdit,
}: {
  entry: Entry;
  write: boolean;
  busy: boolean;
  act: Act;
  onEdit: () => void;
}) {
  const ask = useConfirm();
  const title = typeof e.data.title === "string" ? e.data.title : e.kind === "alias" ? `→ ${String(e.data.to)}` : "";
  async function archive() {
    if (
      !e.archivedAt &&
      !(await ask.confirm({
        title: t("labCatalogue.archive"),
        body: t("labCatalogue.archiveConfirm", { key: e.key }),
        confirmLabel: t("labCatalogue.archive"),
      }))
    )
      return;
    void act(() => api(`/lab/catalog/${e.kind}/${e.key}/archive`, { archived: !e.archivedAt }));
  }
  return (
    <SummaryRow
      title={title ? `${e.key} · ${title}` : e.key}
      badges={
        <>
          {e.templateNewer && !e.archivedAt && (
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
              {t("labCatalogue.templateNewer")}
            </span>
          )}
          {e.archivedAt && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{t("labCatalogue.archived")}</span>
          )}
        </>
      }
      meta={t("labCatalogue.meta", { position: e.position, at: when(e.updatedAt) })}
      aside={
        <>
          {ask.element}
          <button type="button" className={quiet} disabled={!write} onClick={onEdit}>
            {t("labCatalogue.edit")}
          </button>
          {e.templateNewer && (
            <button
              type="button"
              className={quiet}
              disabled={!write || busy}
              onClick={() => void act(() => api(`/lab/catalog/${e.kind}/${e.key}/take-template`, {}))}
            >
              {t("labCatalogue.takeTemplate")}
            </button>
          )}
          <button type="button" className={quiet} disabled={!write || busy} onClick={() => void archive()}>
            {e.archivedAt ? t("labCatalogue.unarchive") : t("labCatalogue.archive")}
          </button>
        </>
      }
    />
  );
}

/** An entry as JSON: the API checks it by its kind and that every base still resolves. */
function EntryDialog({
  dialog,
  write,
  reload,
}: {
  dialog: ReturnType<typeof useDialog<{ kind: Kind; entry: Entry | null }>>;
  write: boolean;
  reload: () => Promise<unknown>;
}) {
  const kind = dialog.value?.kind ?? "base";
  const entry = dialog.value?.entry ?? null;
  const [text, setText] = useState(() => JSON.stringify(entry?.data ?? {}, null, 2));
  return (
    <FormDialog
      {...dialog.props}
      size="xl"
      title={
        entry
          ? t("labCatalogue.editTitle", { key: entry.key })
          : t("labCatalogue.newTitle", { kind: t(`labCatalogue.kinds.${kind}`) })
      }
      description={t("labCatalogue.editHint")}
      submitLabel={t("labCatalogue.save")}
      disabled={!write}
      onSubmit={async (f) => {
        let data: unknown;
        try {
          data = JSON.parse(text);
        } catch {
          throw new Error(t("labCatalogue.notJson"));
        }
        const key = entry?.key ?? String(f.get("key"));
        const position = Number(f.get("position"));
        await api(`/lab/catalog/${kind}/${key}`, undefined, "PUT", { data, position });
        await reload();
      }}
    >
      {!entry && (
        <label className="grid gap-1">
          {t("labCatalogue.key")}
          <input className={field} name="key" required pattern="[a-zA-Z0-9][a-zA-Z0-9.\-]{0,59}" />
        </label>
      )}
      <label className="grid gap-1">
        {t("labCatalogue.position")}
        <input
          className={field}
          name="position"
          type="number"
          min={0}
          max={10000}
          defaultValue={entry?.position ?? 1000}
        />
        <span className="text-xs text-slate-500">{t("labCatalogue.positionHint")}</span>
      </label>
      <label className="grid gap-1">
        {t("labCatalogue.data")}
        <textarea
          className={`${field} font-mono text-xs`}
          rows={22}
          value={text}
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
    </FormDialog>
  );
}
