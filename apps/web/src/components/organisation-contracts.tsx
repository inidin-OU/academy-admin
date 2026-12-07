"use client";

/** An organisation's contracts: accepted versions, notices, restrictions, provider switches and exports. */
import { useCallback, useEffect, useState } from "react";
import { Alert, field, quiet, when } from "@/components/shell";
import { ConfirmDialog, FormDialog, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { Fact, Facts } from "@/components/parts";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

/** As the console's GET /api/organisations/:id/contracts answers (contracts.ts). */
interface Contracts {
  accepted: { kind: string; version: string; acceptedAt: string; signer: string }[];
  notices: { kind: string; version: string; sentAt: string; effectiveAt: string }[];
  restrictions: {
    id: string;
    kind: string;
    facts: string;
    rule: string;
    effectiveAt: string;
    imposedBy: string;
    imposedAt: string;
    liftedAt: string | null;
    liftedBy: string | null;
    liftNote: string | null;
    notifiedAt: string | null;
  }[];
  switching: {
    id: string;
    requestedAt: string;
    switchAt: string;
    transitionUntil: string;
    retrieveUntil: string;
    extended: boolean;
    withdrawnAt: string | null;
    erasedAt: string | null;
  }[];
  exports: { status: string; requestedAt: string; finishedAt: string | null }[];
}
interface Mail {
  status: string;
  told?: boolean;
  code?: string | null;
}

const KINDS = ["catalogue_hidden", "marketplace_suspended", "termination"] as const;

/**
 * An organisation's contracts as the platform's team runs them (portal ADR 0260, 0267): versions
 * accepted and notices sent; restrictions with their statement of reasons, imposed and lifted here
 * (each in a dialog) and mailed by the portal; requests to switch provider and exports.
 */
export function OrganisationContracts({ orgId, canWrite }: { orgId: string; canWrite: boolean }) {
  const [data, setData] = useState<Contracts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<(typeof KINDS)[number]>("catalogue_hidden");
  const imposeOne = useDialog();
  const liftOne = useDialog<string>();
  const base = `/organisations/${orgId}`;
  const load = useCallback(
    () =>
      api<Contracts>(`${base}/contracts`).then(setData, (e: unknown) =>
        setError(e instanceof Error ? e.message : String(e)),
      ),
    [base],
  );
  useEffect(() => void load(), [load]);

  const told = (out: { mail?: Mail } | undefined) => {
    if (out?.mail)
      setNotice(
        out.mail.told
          ? t("organisations.contracts.mailed")
          : t("organisations.contracts.mailPending", { status: out.mail.code ?? out.mail.status }),
      );
  };
  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      told((await fn()) as { mail?: Mail } | undefined);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function impose(f: FormData) {
    const effectiveOn = String(f.get("effectiveOn") || "");
    const without = String(f.get("withoutNoticeBecause") || "").trim();
    setNotice(null);
    told(
      await api<{ mail?: Mail }>(`${base}/restrictions`, {
        kind,
        facts: String(f.get("facts") ?? ""),
        rule: String(f.get("rule") ?? ""),
        ...(effectiveOn ? { effectiveOn } : {}),
        ...(without ? { withoutNoticeBecause: without } : {}),
      }),
    );
    await load();
  }
  async function lift(id: string, note: string) {
    setNotice(null);
    told(await api<{ mail?: Mail }>(`${base}/restrictions/${id}/lift`, { note }));
    await load();
  }

  if (!data) return <Alert text={error} />;
  const open = data.restrictions.filter((r) => !r.liftedAt);
  const free = KINDS.filter((k) => !open.some((r) => r.kind === k));
  const name = (k: string) => t(`organisations.contracts.kinds.${k}` as MessageKey);
  const lifting = data.restrictions.find((r) => r.id === liftOne.value);
  return (
    <div className="space-y-3 text-sm">
      <Alert text={error} />
      {notice && (
        <p role="status" className="text-teal-700">
          {notice}
        </p>
      )}

      <AcceptedFacts data={data} />

      <div className="flex flex-wrap items-center gap-2 pt-2">
        <h4 className="flex-1 font-medium">{t("organisations.contracts.restrictions")}</h4>
        {canWrite && free.length > 0 && (
          <button
            type="button"
            className={quiet}
            onClick={() => {
              setKind(free[0]!);
              imposeOne.show();
            }}
          >
            {t("organisations.contracts.impose")}
          </button>
        )}
      </div>
      {data.restrictions.length === 0 && <p className="text-slate-500">{t("organisations.contracts.none")}</p>}
      <div className="space-y-2">
        {data.restrictions.map((r) => (
          <Fold
            key={r.id}
            title={name(r.kind)}
            tone={r.liftedAt ? "default" : "warn"}
            meta={[
              t("organisations.contracts.from", { at: when(r.effectiveAt) }),
              r.imposedBy,
              r.liftedAt
                ? t("organisations.contracts.lifted", { at: when(r.liftedAt), by: r.liftedBy ?? "" })
                : !r.notifiedAt && t("organisations.contracts.notToldYet"),
            ]
              .filter(Boolean)
              .join(" · ")}
            aside={
              <>
                <span
                  className={`rounded px-1.5 py-0.5 text-xs ${r.liftedAt ? "bg-slate-100 text-slate-600" : "bg-amber-100 text-amber-800"}`}
                >
                  {r.liftedAt ? t("organisations.contracts.liftedShort") : t("organisations.contracts.active")}
                </span>
                {!r.liftedAt && canWrite && (
                  <button type="button" className={quiet} onClick={() => liftOne.show(r.id)}>
                    {t("organisations.contracts.lift")}
                  </button>
                )}
              </>
            }
          >
            <Facts>
              <Fact label={t("organisations.contracts.facts")}>{r.facts}</Fact>
              <Fact label={t("organisations.contracts.rule")}>{r.rule}</Fact>
              {r.liftedAt && r.liftNote && <Fact label={t("organisations.contracts.liftNote")}>{r.liftNote}</Fact>}
            </Facts>
          </Fold>
        ))}
      </div>

      <ConfirmDialog
        {...liftOne.props}
        title={t("organisations.contracts.liftTitle", { kind: lifting ? name(lifting.kind) : "" })}
        confirmLabel={t("organisations.contracts.lift")}
        reason={{ label: t("organisations.contracts.liftNote"), maxLength: 2000, multiline: true }}
        onConfirm={(note) => lift(liftOne.value!, note)}
      />

      <FormDialog
        {...imposeOne.props}
        title={t("organisations.contracts.impose")}
        description={t("organisations.contracts.imposeHint")}
        size="lg"
        danger
        submitLabel={t("organisations.contracts.imposeButton")}
        onSubmit={impose}
      >
        <label className="grid gap-1">
          {t("organisations.contracts.kind")}
          <select className={field} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {free.map((k) => (
              <option key={k} value={k}>
                {name(k)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          {t("organisations.contracts.facts")}
          <textarea
            className={field}
            name="facts"
            required
            minLength={10}
            maxLength={4000}
            rows={4}
            placeholder={t("organisations.contracts.factsHint")}
          />
        </label>
        <label className="grid gap-1">
          {t("organisations.contracts.rule")}
          <input
            className={field}
            name="rule"
            required
            minLength={3}
            maxLength={1000}
            placeholder={t("organisations.contracts.ruleHint")}
          />
        </label>
        <label className="grid gap-1">
          {t("organisations.contracts.effectiveOn")}
          <input className={field} name="effectiveOn" type="date" />
        </label>
        {kind === "termination" && (
          <label className="grid gap-1">
            {t("organisations.contracts.withoutNotice")}
            <input className={field} name="withoutNoticeBecause" maxLength={1000} />
          </label>
        )}
      </FormDialog>

      {data.switching.length > 0 && (
        <Fold
          title={t("organisations.contracts.switching")}
          meta={String(data.switching.length)}
          open={data.switching.some((s) => !s.withdrawnAt && !s.erasedAt)}
        >
          <ul className="space-y-1">
            {data.switching.map((s) => (
              <li key={s.id}>
                {t("organisations.contracts.switchLine", {
                  from: when(s.switchAt),
                  transition: when(s.transitionUntil),
                  retrieve: when(s.retrieveUntil),
                })}
                {s.withdrawnAt
                  ? ` · ${t("organisations.contracts.withdrawn")}`
                  : s.erasedAt
                    ? ` · ${t("organisations.contracts.erased", { at: when(s.erasedAt) })}`
                    : ""}
                {canWrite && !s.withdrawnAt && !s.erasedAt && Date.parse(s.retrieveUntil) < Date.now() && (
                  <button
                    type="button"
                    className={`${quiet} ml-2`}
                    disabled={busy}
                    onClick={() => void run(() => api(`/switch-requests/${s.id}/erased`, {}))}
                  >
                    {t("organisations.contracts.confirmErased")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Fold>
      )}
      {data.exports.length > 0 && (
        <p className="text-slate-500">
          {t("organisations.contracts.exports", {
            list: data.exports.map((e) => `${when(e.requestedAt)} (${e.status})`).join(", "),
          })}
        </p>
      )}
    </div>
  );
}

/** The terms and the data processing agreement: the version accepted (or not) and a notice of a new one. */
function AcceptedFacts({ data }: { data: Contracts }) {
  return (
    <Facts>
      {(["terms", "dpa"] as const).map((k) => {
        const a = data.accepted.find((x) => x.kind === k);
        const n = data.notices.find((x) => x.kind === k);
        return (
          <Fact key={k} label={t(`organisations.contracts.docs.${k}` as MessageKey)}>
            {a
              ? t("organisations.contracts.acceptedLine", {
                  version: a.version,
                  at: when(a.acceptedAt),
                  signer: a.signer,
                })
              : t("organisations.contracts.notAccepted")}
            {n && (
              <span className="block text-slate-500">
                {t("organisations.contracts.noticeLine", {
                  version: n.version,
                  sent: when(n.sentAt),
                  effective: when(n.effectiveAt),
                })}
              </span>
            )}
          </Fact>
        );
      })}
    </Facts>
  );
}
