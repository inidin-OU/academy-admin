"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, button, field, quiet, when } from "@/components/shell";
import { Dialog, useConfirm } from "@/components/dialog";
import { api, ApiError } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import type { KitAct } from "@/lib/kits";
import { UnitTable, type UnitRow } from "./unit-table";

/** The block whose version is open in the dialog. */
export interface OpenVersion {
  number: string;
  title: string;
  versionId: string;
}

/**
 * A block's version in a dialog: its text, its checks and the reviewer's decision are long, so they
 * are read and decided here instead of under the block's row.
 */
export function VersionDialog({
  block,
  onClose,
  write,
  decide,
  busy,
  act,
}: {
  block: OpenVersion | null;
  onClose: () => void;
  write: boolean;
  decide: boolean;
  busy: boolean;
  act: KitAct;
}) {
  return (
    <Dialog
      open={!!block}
      onClose={onClose}
      size="lg"
      title={block ? `${block.number} ${block.title}` : ""}
      testId="kit-version-dialog"
    >
      {block && (
        <VersionDetail id={block.versionId} write={write} decide={decide} busy={busy} act={act} onGone={onClose} />
      )}
    </Dialog>
  );
}

interface VersionView {
  id: string;
  status: string;
  gaps: string[];
  author: { provider: string; model: string } | null;
  approvedBy: string | null;
  approvedAt: string | null;
  blockedReason: string | null;
  body: {
    objectives: string[];
    explanation: string;
    examples: unknown[];
    exercises: unknown[];
    questions: unknown[];
    claims: { key: string; sentence: string; kind: string }[];
    sources: { url: string; title: string }[];
  };
  checks: Record<
    string,
    {
      at: string;
      current: boolean;
      by: { provider: string } | null;
      passed: boolean;
      notes: string;
      results?: { key: string; passed: boolean; note?: string }[];
    }
  >;
  /** What it lost against the approved version it would replace, and why it was taken anyway (portal ADR 0406). */
  lostAgainstApproved: string[];
  thinnerAccepted: string | null;
  /** The check list's units with their results (portal ADR 0505); null without a check list. */
  units: UnitRow[] | null;
}

/** A version's text and checks; reviewers approve or block it, writers delete a draft. */
export function VersionDetail({
  id,
  write,
  decide,
  busy,
  act,
  onGone,
}: {
  id: string;
  write: boolean;
  decide: boolean;
  busy: boolean;
  act: KitAct;
  onGone?: () => void;
}) {
  const ask = useConfirm();
  const [v, setV] = useState<VersionView | null>(null);
  const [reason, setReason] = useState("");
  const [thinnerReason, setThinnerReason] = useState("");
  const load = useCallback(
    () =>
      api<{ version: VersionView }>(`/kits/versions/${id}`).then(
        (r) => setV(r.version),
        () => setV(null),
      ),
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (!v) return null;
  const run = (fn: () => Promise<unknown>) => void act(fn).then(load);
  return (
    <div className="my-2 space-y-2 rounded-lg bg-slate-50 px-3 py-2">
      <VersionHead v={v} />
      {v.units && <UnitTable units={v.units} />}
      <p className="text-xs text-slate-600">
        {t("kits.version.counts", {
          examples: v.body.examples.length,
          exercises: v.body.exercises.length,
          questions: v.body.questions.length,
          claims: v.body.claims.length,
          sources: v.body.sources.length,
        })}
      </p>
      <ul className="list-disc pl-5 text-xs">
        {v.body.objectives.map((o) => (
          <li key={o}>{o}</li>
        ))}
      </ul>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-xs">{v.body.explanation}</pre>
      {v.status === "draft" && v.lostAgainstApproved.length > 0 && (
        <div className="space-y-1 rounded border border-amber-300 bg-amber-50 p-2 text-xs">
          <p>{t("kits.version.thinner", { lost: v.lostAgainstApproved.join("; ") })}</p>
          {decide && v.gaps.every((g) => g === "thinner_than_approved") && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={`${field} w-72`}
                value={thinnerReason}
                onChange={(e) => setThinnerReason(e.target.value)}
                maxLength={1000}
                placeholder={t("kits.version.thinnerReason")}
                aria-label={t("kits.version.thinnerReason")}
              />
              <button
                type="button"
                className={quiet}
                disabled={busy || !thinnerReason.trim()}
                onClick={() =>
                  void ask
                    .confirm({ title: t("kits.version.approveThinner"), body: t("kits.version.thinnerConfirm") })
                    .then(
                      (ok) =>
                        ok && run(() => api(`/kits/versions/${id}/approve`, { acceptThinner: thinnerReason.trim() })),
                    )
                }
              >
                {t("kits.version.approveThinner")}
              </button>
            </div>
          )}
        </div>
      )}
      {v.thinnerAccepted && (
        <p className="text-xs text-slate-600">{t("kits.version.thinnerAccepted", { reason: v.thinnerAccepted })}</p>
      )}
      {decide && v.status === "draft" && <OpenClaims id={id} version={v} busy={busy} onSaved={(next) => setV(next)} />}
      <div className="flex flex-wrap items-center gap-2">
        {decide && v.status === "draft" && (
          <button
            type="button"
            className={button}
            disabled={busy || v.gaps.length > 0}
            onClick={() => run(() => api(`/kits/versions/${id}/approve`, {}))}
          >
            {t("kits.version.approve")}
          </button>
        )}
        {decide && v.status !== "blocked" && (
          <>
            <input
              className={`${field} w-64`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={1000}
              placeholder={t("kits.version.reason")}
              aria-label={t("kits.version.reason")}
            />
            <button
              type="button"
              className={`${quiet} text-red-700`}
              disabled={busy || !reason.trim()}
              onClick={() =>
                void ask
                  .confirm({ title: t("kits.version.block"), body: t("kits.version.blockConfirm"), danger: true })
                  .then((ok) => ok && run(() => api(`/kits/versions/${id}/block`, { reason })))
              }
            >
              {t("kits.version.block")}
            </button>
          </>
        )}
        {write && v.status === "draft" && (
          <button
            type="button"
            className={quiet}
            disabled={busy}
            onClick={() =>
              void ask
                .confirm({ title: t("kits.version.delete"), body: t("kits.version.deleteConfirm"), danger: true })
                .then((ok) => {
                  if (ok) void act(() => api(`/kits/versions/${id}`, undefined, "DELETE").then(() => onGone?.()));
                })
            }
          >
            {t("kits.version.delete")}
          </button>
        )}
      </div>
    </div>
  );
}

/** Who wrote a version, who approved or blocked it, and how its checks came out. */
function VersionHead({ v }: { v: VersionView }) {
  return (
    <>
      <p className="text-xs text-slate-600">
        {v.author
          ? t("kits.version.author", { provider: v.author.provider, model: v.author.model })
          : t("kits.version.byPerson")}
        {v.approvedAt &&
          ` · ${t("kits.version.approved", { at: when(v.approvedAt), by: v.approvedBy ?? t("kits.version.platformTeam") })}`}
        {v.blockedReason && ` · ${t("kits.version.blocked", { reason: v.blockedReason })}`}
      </p>
      <ul className="flex flex-wrap gap-x-4 text-xs">
        {Object.entries(v.checks).map(([kind, c]) => (
          <li key={kind} className={c.passed && c.current ? "text-emerald-800" : "text-amber-800"}>
            {t(`kits.checks.${kind}` as MessageKey)}: {t(c.passed ? "kits.version.passed" : "kits.version.failed")}
            {!c.current && ` (${t("kits.version.oldText")})`}
            {c.by && ` · ${c.by.provider}`}
          </li>
        ))}
        {Object.keys(v.checks).length === 0 && <li className="text-slate-500">{t("kits.version.noChecks")}</li>}
      </ul>
    </>
  );
}

type Judgement = { verdict: "" | "confirmed" | "wrong"; note: string; url: string };

/**
 * The statements of a draft the factory couldn't prove (portal ADR 0414): a reviewer judges each
 * right or wrong, with why; one about the law only with the address of its source.
 */
function OpenClaims({
  id,
  version,
  busy,
  onSaved,
}: {
  id: string;
  version: VersionView;
  busy: boolean;
  onSaved: (v: VersionView) => void;
}) {
  const check = version.checks.claims;
  const [judged, setJudged] = useState<Record<string, Judgement>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  if (!check?.current || check.passed) return null;
  const results = new Map((check.results ?? []).map((r) => [r.key, r]));
  const open = version.body.claims.filter((c) => !results.get(c.key)?.passed);
  if (!open.length) return null;
  const of = (key: string): Judgement => judged[key] ?? { verdict: "", note: "", url: "" };
  const set = (key: string, change: Partial<Judgement>) => {
    setSaved(false);
    setJudged((all) => ({ ...all, [key]: { ...of(key), ...change } }));
  };
  const chosen = open.filter((c) => of(c.key).verdict);
  const ready =
    chosen.length > 0 &&
    chosen.every((c) => {
      const j = of(c.key);
      return (
        j.note.trim().length >= 3 &&
        (j.verdict !== "confirmed" || c.kind !== "law" || /^https?:\/\/\S+$/.test(j.url.trim()))
      );
    });
  async function save() {
    setSaving(true);
    setError(null);
    try {
      const verdicts = chosen.map((c) => {
        const j = of(c.key);
        return { key: c.key, verdict: j.verdict, note: j.note.trim(), ...(j.url.trim() ? { url: j.url.trim() } : {}) };
      });
      const r = await api<{ version: VersionView }>(`/kits/versions/${id}/claims`, { verdicts });
      setJudged({});
      setSaved(true);
      onSaved(r.version);
    } catch (e) {
      setError(e instanceof ApiError ? (e.detail ?? e.code) : String(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="space-y-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs">
      <h4 className="font-semibold">{t("kits.version.openClaims", { count: open.length })}</h4>
      <p className="text-slate-700">{t("kits.version.openClaimsIntro")}</p>
      <ul className="space-y-3">
        {open.map((c) => {
          const j = of(c.key);
          const note = results.get(c.key)?.note;
          return (
            <li key={c.key} className="space-y-1">
              <p className="font-medium">{c.sentence}</p>
              <p className="text-slate-600">
                {t("kits.version.claimKind", { kind: c.kind })}
                {note && ` · ${t("kits.version.claimNote", { note })}`}
              </p>
              <fieldset className="flex flex-wrap gap-3">
                <legend className="sr-only">{c.sentence}</legend>
                {(["", "confirmed", "wrong"] as const).map((verdict) => (
                  <label key={verdict || "skip"} className="flex items-center gap-1">
                    <input
                      type="radio"
                      name={`claim-${id}-${c.key}`}
                      checked={j.verdict === verdict}
                      onChange={() => set(c.key, { verdict })}
                    />
                    {t(
                      verdict === "confirmed"
                        ? "kits.version.claimRight"
                        : verdict === "wrong"
                          ? "kits.version.claimWrong"
                          : "kits.version.claimSkip",
                    )}
                  </label>
                ))}
              </fieldset>
              {j.verdict && (
                <div className="flex flex-wrap gap-2">
                  <input
                    className={`${field} w-72`}
                    value={j.note}
                    maxLength={1000}
                    onChange={(e) => set(c.key, { note: e.target.value })}
                    placeholder={t("kits.version.claimWhy")}
                    aria-label={t("kits.version.claimWhy")}
                  />
                  {j.verdict === "confirmed" && (
                    <input
                      className={`${field} w-72`}
                      type="url"
                      value={j.url}
                      maxLength={2000}
                      onChange={(e) => set(c.key, { url: e.target.value })}
                      placeholder={t("kits.version.claimUrl")}
                      aria-label={t("kits.version.claimUrl")}
                    />
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={quiet} disabled={busy || saving || !ready} onClick={() => void save()}>
          {t("kits.version.claimsSave")}
        </button>
        {saved && (
          <span role="status" className="text-emerald-800">
            {t("kits.version.claimsSaved")}
          </span>
        )}
      </div>
      <p className="text-slate-600">{t("kits.version.claimsWrongHint")}</p>
      <Alert text={error} />
    </section>
  );
}
