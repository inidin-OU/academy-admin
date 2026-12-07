"use client";

import { useCallback, useState } from "react";
import { FormDialog, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { Alert, button, card, danger, field, Shell, Title, useMay, useData, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

type Show = "open" | "decided" | "all";
interface Request {
  id: string;
  tenantId: string;
  organisation: string;
  state: "off" | "requested" | "on" | "declined";
  responsibility: string;
  purposeBasis: string;
  contractFlow: string;
  readiness: string;
  requestedAt: string;
  /** Working days since the request, counted in the platform's days by the API. */
  workingDays: number;
  decision: "approved" | "declined" | null;
  decidedBy: string | null;
  decidedAt: string | null;
  note: string | null;
  prerequisites: {
    dpa: { version: string | null; ok: boolean; minimum: string };
    review: { kind: "own" | "hosted" | null; ok: boolean };
  };
}
type Part = (typeof PARTS)[number];
interface View {
  available: boolean;
  checks: Record<Part, string[]>;
  requests: Request[];
}
const PARTS = ["responsibility", "purposeBasis", "contractFlow", "readiness"] as const;
const STANDARDS = ["dpa", "review", "basis", "unclear", "location"] as const;
/** The process of 01.12.2026: decided within 10 working days, flagged after 7. */
const OVERDUE = 7;
const DECLINE_NOTE_MIN = 20;

const ready = (r: Request) => r.prerequisites.dpa.ok && r.prerequisites.review.ok;

/** What the console checked itself: the agreement's version and a ready review model. */
function Prerequisites({ r }: { r: Request }) {
  const { dpa, review } = r.prerequisites;
  const kind = review.kind ? t(`knowledgeProtection.reviewKind.${review.kind}` as MessageKey) : "";
  const line = (ok: boolean, text: string) => (
    <li className={ok ? "text-emerald-700" : "text-amber-800"}>
      {ok ? "✓" : "✗"} {text}
    </li>
  );
  return (
    <div className="text-sm" data-testid="protection-prerequisites">
      <p className="font-medium">{t("knowledgeProtection.prerequisites")}</p>
      <ul className="mt-1 space-y-0.5">
        {line(
          dpa.ok,
          dpa.ok
            ? t("knowledgeProtection.dpaOk", { version: dpa.version ?? "" })
            : dpa.version
              ? t("knowledgeProtection.dpaMissing", { version: dpa.version, minimum: dpa.minimum })
              : t("knowledgeProtection.dpaNone", { minimum: dpa.minimum }),
        )}
        {line(
          review.ok,
          review.ok
            ? t("knowledgeProtection.reviewOk", { kind })
            : review.kind
              ? t("knowledgeProtection.reviewNotReady", { kind })
              : t("knowledgeProtection.reviewNone"),
        )}
      </ul>
    </div>
  );
}

/** The note of a decline, with standard texts to start from. */
function DeclineNote() {
  const [note, setNote] = useState("");
  return (
    <label className="flex flex-col gap-1">
      <span className="font-medium">{t("knowledgeProtection.note")}</span>
      <select
        className={field}
        aria-label={t("knowledgeProtection.standard")}
        value=""
        onChange={(e) => {
          const key = e.target.value as (typeof STANDARDS)[number] | "";
          if (key)
            setNote((n) =>
              [n.trim(), t(`knowledgeProtection.standards.${key}` as MessageKey)].filter(Boolean).join(" "),
            );
        }}
      >
        <option value="">{t("knowledgeProtection.standardPick")}</option>
        {STANDARDS.map((k) => (
          <option key={k} value={k}>
            {t(`knowledgeProtection.standards.${k}` as MessageKey)}
          </option>
        ))}
      </select>
      <textarea
        className={field}
        name="note"
        rows={4}
        minLength={DECLINE_NOTE_MIN}
        maxLength={1000}
        required
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <span className="text-slate-500">{t("knowledgeProtection.noteRequired")}</span>
    </label>
  );
}

/**
 * Operations → Protection mode (the portal's ADR 0482): an organisation whose documents are always
 * sensitive asks for the protection mode of its knowledge sources with a declaration in four parts.
 * Operations reads it and approves or declines it with a note; an approved mode can be switched off
 * again. The legal basis stays the organisation's.
 */
export default function KnowledgeProtectionPage() {
  return (
    <Shell>
      <Body />
    </Shell>
  );
}

function Body() {
  const [show, setShow] = useState<Show>("open");
  const load = useCallback(() => api<View>(`/knowledge-protection?show=${show}`), [show]);
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("knowledgeProtection");
  const decide = useDialog<{ request: Request; decision: "approved" | "declined" }>();
  const off = useDialog<Request>();

  return (
    <>
      <Title title={t("knowledgeProtection.title")} intro={t("knowledgeProtection.intro")} />
      <Alert text={error} />
      {data && !data.available && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {t("knowledgeProtection.unavailable")}
        </p>
      )}
      {data?.available && (
        <section className={`${card} px-4 py-3`}>
          <div className="mb-3 flex gap-1" role="tablist">
            {(["open", "decided", "all"] as const).map((s) => (
              <button
                key={s}
                type="button"
                role="tab"
                aria-selected={show === s}
                onClick={() => setShow(s)}
                className={`rounded-lg px-3 py-1 text-sm font-medium ${show === s ? "bg-brand-600 text-white" : "text-brand-600 hover:bg-slate-50"}`}
              >
                {t(`knowledgeProtection.show.${s}` as MessageKey)}
              </button>
            ))}
          </div>
          {data.requests.length === 0 ? (
            <p className="text-sm text-slate-500">{t("knowledgeProtection.none")}</p>
          ) : (
            <ul className="space-y-2" data-testid="knowledge-protection-requests">
              {data.requests.map((r) => (
                <li key={r.id}>
                  <Fold
                    id={`protection-${r.id}`}
                    card
                    title={r.organisation}
                    meta={[
                      `${t("knowledgeProtection.requested")} ${when(r.requestedAt)}`,
                      t(`knowledgeProtection.state.${r.state}` as MessageKey),
                      ...(r.decision
                        ? []
                        : [
                            t("knowledgeProtection.open", {
                              days: String(r.workingDays),
                            }),
                          ]),
                    ].join(" · ")}
                  >
                    {!r.decision && r.workingDays >= OVERDUE && (
                      <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                        {t("knowledgeProtection.overdue")}
                      </p>
                    )}
                    <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
                      {PARTS.map((k) => (
                        <div key={k} className="contents">
                          <dt className="font-medium">{t(`knowledgeProtection.parts.${k}` as MessageKey)}</dt>
                          <dd className="whitespace-pre-wrap">{r[k]}</dd>
                        </div>
                      ))}
                    </dl>
                    {r.decision ? (
                      <p className="text-sm text-slate-600">
                        {t(`knowledgeProtection.decision.${r.decision}` as MessageKey)} ·{" "}
                        {r.decidedAt && when(r.decidedAt)} · {r.decidedBy}
                        {r.note && ` · ${r.note}`}
                      </p>
                    ) : (
                      <Prerequisites r={r} />
                    )}
                    {!r.decision && write && !ready(r) && (
                      <p className="text-sm text-slate-500">{t("knowledgeProtection.blocked")}</p>
                    )}
                    {!r.decision && write && (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className={button}
                          disabled={busy || !ready(r)}
                          onClick={() => decide.show({ request: r, decision: "approved" })}
                        >
                          {t("knowledgeProtection.approve")}
                        </button>
                        <button
                          type="button"
                          className={danger}
                          disabled={busy}
                          onClick={() => decide.show({ request: r, decision: "declined" })}
                        >
                          {t("knowledgeProtection.decline")}
                        </button>
                      </div>
                    )}
                    {write && r.state === "on" && r.decision === "approved" && (
                      <button type="button" className={danger} disabled={busy} onClick={() => off.show(r)}>
                        {t("knowledgeProtection.switchOff")}
                      </button>
                    )}
                  </Fold>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {write && decide.value && (
        <FormDialog
          {...decide.props}
          title={`${t(decide.value.decision === "approved" ? "knowledgeProtection.approve" : "knowledgeProtection.decline")}: ${decide.value.request.organisation}`}
          submitLabel={t(
            decide.value.decision === "approved" ? "knowledgeProtection.approve" : "knowledgeProtection.decline",
          )}
          onSubmit={async (f) => {
            const v = decide.value;
            if (!v) return null;
            await act(() =>
              api(`/knowledge-protection/${v.request.id}`, undefined, "PUT", {
                decision: v.decision,
                note: String(f.get("note") ?? ""),
                checks: f.getAll("check").map(String),
              }),
            );
            await reload();
            return null;
          }}
        >
          <p className="text-sm text-slate-500">
            {t(
              decide.value.decision === "approved"
                ? "knowledgeProtection.approveIntro"
                : "knowledgeProtection.declineIntro",
            )}
          </p>
          {decide.value.decision === "approved" ? (
            <>
              <fieldset className="space-y-3" data-testid="protection-checklist">
                <legend className="font-medium">{t("knowledgeProtection.checklist")}</legend>
                {PARTS.map((part) => (
                  <div key={part} className="space-y-1">
                    <p className="text-sm text-slate-500">{t(`knowledgeProtection.parts.${part}` as MessageKey)}</p>
                    {(data?.checks[part] ?? []).map((id) => (
                      <label key={id} className="flex items-start gap-2 text-sm">
                        <input type="checkbox" name="check" value={id} required className="mt-1" />
                        <span>{t(`knowledgeProtection.checks.${id}` as MessageKey)}</span>
                      </label>
                    ))}
                  </div>
                ))}
              </fieldset>
              <label className="flex flex-col gap-1">
                <span className="font-medium">{t("knowledgeProtection.note")}</span>
                <textarea className={field} name="note" rows={3} maxLength={1000} />
                <span className="text-slate-500">{t("knowledgeProtection.noteHint")}</span>
              </label>
            </>
          ) : (
            <DeclineNote />
          )}
        </FormDialog>
      )}
      {write && off.value && (
        <FormDialog
          {...off.props}
          title={`${t("knowledgeProtection.switchOff")}: ${off.value.organisation}`}
          submitLabel={t("knowledgeProtection.switchOff")}
          onSubmit={async (f) => {
            const r = off.value;
            if (!r) return null;
            await act(() =>
              api(`/knowledge-protection/organisations/${r.tenantId}/off`, { note: String(f.get("note") ?? "") }),
            );
            await reload();
            return null;
          }}
        >
          <p className="text-sm text-slate-500">{t("knowledgeProtection.switchOffIntro")}</p>
          <label className="flex flex-col gap-1">
            <span className="font-medium">{t("knowledgeProtection.note")}</span>
            <textarea className={field} name="note" rows={3} minLength={3} maxLength={1000} required />
          </label>
        </FormDialog>
      )}
    </>
  );
}
