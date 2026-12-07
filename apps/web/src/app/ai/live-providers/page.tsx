"use client";

/** Operator approval and configuration of live AI services. */

import { Alert, danger, field, quiet, Shell, Title, useMay, useData } from "@/components/shell";
import { FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { date, day, today } from "@/lib/dates";

type Mode = "live_conversation" | "live_transcription";
type Provider = "openai" | "mistral";
type Basis = "eu_only" | "adequacy" | "scc" | "other";
const BASES: Basis[] = ["eu_only", "adequacy", "scc", "other"];

interface Approval {
  legalBasis: string;
  dpaReference: string;
  transferBasis: Basis;
  transferDetails: string;
  dataFlows: string;
  reviewOn: string | null;
  recordedBy: string | null;
  recordedAt: string;
  updatedBy: string | null;
  updatedAt: string;
}
interface Pair {
  provider: Provider;
  mode: Mode;
  approval: Approval | null;
}
const load = () => api<{ pairs: Pair[] }>("/live-providers").then((r) => r.pairs);
/** When an entry was recorded or changed (an instant), and its review day (a calendar day), as "3 Dec 2026". */
const SHORT = { day: "numeric", month: "short", year: "numeric" } as const;
const on = (iso: string) => date(iso, SHORT);
const onDay = (value: string) => day(value, SHORT);

/**
 * AI → Live providers (the portal's ADR 0311): the platform's approval of each provider it offers a
 * live mode with. The portal opens the mode on the platform's AI only while its entry is recorded.
 */
export default function LiveProvidersPage() {
  return (
    <Shell>
      <Body />
    </Shell>
  );
}

function Body() {
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("liveProviders");
  return (
    <>
      <Title title={t("liveProviders.title")} intro={t("liveProviders.intro")} />
      <Alert text={error} />
      {!write && <p className="text-sm text-slate-600">{t("liveProviders.readOnly")}</p>}
      <div className="space-y-2">
        {data?.map((p) => (
          <PairCard key={`${p.provider}:${p.mode}`} pair={p} write={write} busy={busy} act={act} reload={reload} />
        ))}
      </div>
    </>
  );
}

/**
 * One provider and live mode: folded to its state (approved since, review due, closed); the approval's
 * facts inside; recording or changing it in a dialog.
 */
function PairCard({
  pair,
  write,
  busy,
  act,
  reload,
}: {
  pair: Pair;
  write: boolean;
  busy: boolean;
  act: <R>(fn: () => Promise<R>) => Promise<R | undefined>;
  reload: () => Promise<void>;
}) {
  const edit = useDialog();
  const ask = useConfirm();
  const a = pair.approval;
  const path = `/live-providers/${pair.provider}/${pair.mode}`;

  async function save(f: FormData) {
    const text = (k: string) => String(f.get(k) ?? "").trim();
    await api(path, undefined, "PUT", {
      legalBasis: text("legalBasis"),
      dpaReference: text("dpaReference"),
      transferBasis: text("transferBasis"),
      transferDetails: text("transferDetails"),
      dataFlows: text("dataFlows"),
      reviewOn: text("reviewOn") || null,
    });
    await reload();
  }
  async function remove() {
    if (
      !(await ask.confirm({
        title: t("liveProviders.remove"),
        body: t("liveProviders.removeConfirm"),
        confirmLabel: t("liveProviders.remove"),
        danger: true,
      }))
    )
      return;
    void act(() => api(path, undefined, "DELETE"));
  }

  const due = a?.reviewOn && a.reviewOn <= today();
  return (
    <Fold
      tone={due ? "warn" : "default"}
      title={
        <>
          {t(`liveProviders.modes.${pair.mode}`)}{" "}
          <span className="font-normal text-slate-500">· {t(`liveProviders.providers.${pair.provider}`)}</span>
        </>
      }
      meta={
        a
          ? [
              t("liveProviders.recordedOn", { date: on(a.recordedAt) }),
              a.reviewOn && t("liveProviders.reviewOnValue", { date: onDay(a.reviewOn) }),
            ]
              .filter(Boolean)
              .join(" · ")
          : t(`liveProviders.modeHints.${pair.mode}`)
      }
      aside={
        <span className="flex gap-1.5 text-xs font-medium">
          {due && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">{t("liveProviders.reviewDue")}</span>
          )}
          <span
            className={`rounded-full px-2 py-0.5 ${a ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-700"}`}
          >
            {a ? t("liveProviders.approved") : t("liveProviders.closed")}
          </span>
        </span>
      }
    >
      {ask.element}
      <p className="text-xs text-slate-500">{t(`liveProviders.modeHints.${pair.mode}`)}</p>
      {a && providerDetails(a)}
      {write && (
        <div className="flex gap-2">
          <button type="button" className={quiet} disabled={busy} onClick={() => edit.show()}>
            {a ? t("liveProviders.edit") : t("liveProviders.add")}
          </button>
          {a && (
            <button type="button" className={danger} disabled={busy} onClick={() => void remove()}>
              {t("liveProviders.remove")}
            </button>
          )}
        </div>
      )}
      {write && providerEditDialog(edit, save, a, pair)}
    </Fold>
  );
}

function providerEditDialog(
  edit: ReturnType<typeof useDialog<true>>,
  save: (f: FormData) => Promise<void>,
  a: Approval | null,
  pair: Pair,
) {
  return (
    <FormDialog
      {...edit.props}
      size="lg"
      submitLabel={t("liveProviders.save")}
      onSubmit={save}
      title={
        <>
          {a ? t("liveProviders.edit") : t("liveProviders.add")}: {t(`liveProviders.modes.${pair.mode}`)} ·{" "}
          {t(`liveProviders.providers.${pair.provider}`)}
        </>
      }
    >
      <label className="grid gap-1">
        {t("liveProviders.legalBasis")}
        <textarea
          className={field}
          name="legalBasis"
          required
          minLength={3}
          maxLength={2000}
          rows={2}
          defaultValue={a?.legalBasis ?? ""}
        />
        <span className="text-xs text-slate-500">{t("liveProviders.legalBasisHint")}</span>
      </label>
      <label className="grid gap-1">
        {t("liveProviders.dpaReference")}
        <input
          className={field}
          name="dpaReference"
          required
          minLength={3}
          maxLength={1000}
          defaultValue={a?.dpaReference ?? ""}
        />
        <span className="text-xs text-slate-500">{t("liveProviders.dpaReferenceHint")}</span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">
          {t("liveProviders.transferBasis")}
          <select className={field} name="transferBasis" defaultValue={a?.transferBasis ?? "eu_only"}>
            {BASES.map((b) => (
              <option key={b} value={b}>
                {t(`liveProviders.transferBases.${b}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          {t("liveProviders.reviewOn")}
          <input className={field} type="date" name="reviewOn" defaultValue={a?.reviewOn ?? ""} />
        </label>
      </div>
      <label className="grid gap-1">
        {t("liveProviders.transferDetails")}
        <textarea
          className={field}
          name="transferDetails"
          required
          minLength={3}
          maxLength={2000}
          rows={2}
          defaultValue={a?.transferDetails ?? ""}
        />
        <span className="text-xs text-slate-500">{t("liveProviders.transferDetailsHint")}</span>
      </label>
      <label className="grid gap-1">
        {t("liveProviders.dataFlows")}
        <textarea
          className={field}
          name="dataFlows"
          required
          minLength={3}
          maxLength={4000}
          rows={3}
          defaultValue={a?.dataFlows ?? ""}
        />
        <span className="text-xs text-slate-500">{t("liveProviders.dataFlowsHint")}</span>
      </label>
    </FormDialog>
  );
}

function providerDetails(a: Approval) {
  return (
    <>
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[12rem_1fr]">
        <dt className="text-slate-500">{t("liveProviders.legalBasis")}</dt>
        <dd className="whitespace-pre-line">{a.legalBasis}</dd>
        <dt className="text-slate-500">{t("liveProviders.dpaReference")}</dt>
        <dd className="whitespace-pre-line">{a.dpaReference}</dd>
        <dt className="text-slate-500">{t("liveProviders.transferBasis")}</dt>
        <dd>
          {t(`liveProviders.transferBases.${a.transferBasis}`)}
          <span className="block whitespace-pre-line text-slate-600">{a.transferDetails}</span>
        </dd>
        <dt className="text-slate-500">{t("liveProviders.dataFlows")}</dt>
        <dd className="whitespace-pre-line">{a.dataFlows}</dd>
      </dl>
      <p className="text-xs text-slate-500">
        {a.recordedBy
          ? t("liveProviders.recorded", { name: a.recordedBy, date: on(a.recordedAt) })
          : t("liveProviders.recordedOn", { date: on(a.recordedAt) })}
        {a.updatedAt !== a.recordedAt &&
          `, ${a.updatedBy ? t("liveProviders.updated", { name: a.updatedBy, date: on(a.updatedAt) }) : t("liveProviders.updatedOn", { date: on(a.updatedAt) })}`}
        {a.reviewOn && `, ${t("liveProviders.reviewOnValue", { date: onDay(a.reviewOn) })}`}
      </p>
    </>
  );
}
