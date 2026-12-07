"use client";

/** The data protection view's data shape and read-only parts: account line, profiling, consents, notices, history. */
import { when } from "@/components/shell";
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { t, type MessageKey } from "@/lib/i18n";

/** An exception the platform or an organisation recorded under Art. 18(2). */
export interface Exception {
  id: string;
  purpose: string;
  basis: string;
  reason: string;
  since: string;
  byOperator: string | null;
}
/** A lifting of the restriction, announced and effective after the notice. */
export interface Lift {
  id: string;
  reason: string;
  announcedAt: string;
  effectiveAt: string;
  effective: boolean;
  byOperator: string | null;
}
/** A person's data protection view as GET /accounts/:id/rights answers. */
export interface Rights {
  account: {
    id: string;
    email: string;
    name: string;
    platform: boolean;
    organisation: { id: string; name: string } | null;
    memberships: { userId: string; organisation: { id: string; name: string }; erased: boolean }[];
  };
  restriction: null | {
    since: string;
    ground: string;
    purposes: string[];
    platform: { inEffect: string[]; exceptions: Exception[]; lift: Lift | null } | null;
    organisations: { organisation: string; exceptions: Exception[]; lift: Lift | null }[];
  };
  profilingObjectedAt: string | null;
  consents: {
    id: string;
    kind: string;
    version: string;
    givenAt: string;
    givenVia: string;
    withdrawnAt: string | null;
    withdrawnVia: string | null;
    organisation: string;
  }[];
  notices: { change: string; fields: string[]; at: string; organisation: string | null; ticket: number | null }[];
  events: {
    kind: string;
    ground: string | null;
    purposes: string[] | null;
    organisation: string | null;
    byPlatform: boolean;
    at: string;
  }[];
  platformDecides: boolean;
  noticeDays: number;
}

/** A restriction purpose's name, as the console shows it. */
export const purposeName = (p: string) => t(`rights.purposes.${p}` as MessageKey);
/** A small badge's look. */
export const badge = "rounded px-1.5 py-0.5 text-xs";

/** The kind of account and the organisations the person is a member of. */
export function AccountLine({ account }: { account: Rights["account"] }) {
  return (
    <p className="text-slate-600">
      {account.platform
        ? t("rights.platformAccount")
        : t("rights.organisationAccount", { organisation: account.organisation?.name ?? "" })}
      {account.memberships.length > 0 &&
        ` ${t("rights.memberships", { list: account.memberships.map((m) => m.organisation.name + (m.erased ? ` (${t("people.status.erased")})` : "")).join(", ") })}`}
    </p>
  );
}

/** The objection to profiling, folded. */
export function ProfilingFold({ data }: { data: Rights }) {
  return (
    <Fold
      title={t("rights.profiling")}
      meta={
        data.profilingObjectedAt
          ? t("rights.objected", { at: when(data.profilingObjectedAt) })
          : t("rights.notObjected")
      }
    >
      <p className={data.profilingObjectedAt ? "" : "text-slate-500"}>
        {data.profilingObjectedAt
          ? t("rights.objected", { at: when(data.profilingObjectedAt) })
          : t("rights.notObjected")}
      </p>
    </Fold>
  );
}

/** The consents with their text version, given and withdrawn, folded. */
export function ConsentsFold({ data }: { data: Rights }) {
  const inForce = data.consents.filter((c) => !c.withdrawnAt).length;
  return (
    <Fold
      title={t("rights.consents")}
      meta={
        data.consents.length
          ? t("rights.consentsLine", { inForce, withdrawn: data.consents.length - inForce })
          : t("rights.noConsents")
      }
    >
      {data.consents.length === 0 ? (
        <p className="text-slate-500">{t("rights.noConsents")}</p>
      ) : (
        <ul className="space-y-0.5">
          {data.consents.map((c) => (
            <li key={c.id}>
              <span className={`${badge} ${c.withdrawnAt ? "bg-slate-100" : "bg-emerald-100 text-emerald-900"}`}>
                {t(c.withdrawnAt ? "rights.withdrawn" : "rights.inForce")}
              </span>{" "}
              {t(`rights.consentKinds.${c.kind}` as MessageKey)} · {c.organisation} ·{" "}
              {t("rights.version", { version: c.version })} · {t("rights.given", { at: when(c.givenAt) })}
              {c.withdrawnAt &&
                ` · ${t("rights.withdrawnAt", { at: when(c.withdrawnAt), via: t(`rights.via.${c.withdrawnVia ?? "unknown"}` as MessageKey) })}`}
            </li>
          ))}
        </ul>
      )}
    </Fold>
  );
}

/** The recipients the portal told of a change, folded. */
export function NoticesFold({ data }: { data: Rights }) {
  return (
    <Fold title={t("rights.notices")} meta={String(data.notices.length)}>
      <More text={t("rights.noticesHint")} className="text-xs text-slate-500" />
      {data.notices.length === 0 ? (
        <p className="text-slate-500">{t("rights.noNotices")}</p>
      ) : (
        <ul className="space-y-0.5">
          {data.notices.map((n, i) => (
            <li key={i}>
              {t(`rights.changes.${n.change}` as MessageKey)} · {n.organisation ?? t("rights.thePlatform")} ·{" "}
              {when(n.at)}
              {n.ticket ? ` · ${t("tickets.number", { number: n.ticket })}` : ""}
            </li>
          ))}
        </ul>
      )}
    </Fold>
  );
}

/** The restriction's history, folded. */
export function HistoryFold({ data }: { data: Rights }) {
  return (
    <Fold title={t("rights.history")} meta={String(data.events.length)}>
      <ul className="space-y-0.5 text-xs text-slate-600">
        {data.events.map((e, i) => (
          <li key={i}>
            {when(e.at)} · {t(`rights.events.${e.kind}` as MessageKey)}
            {e.purposes?.length ? ` (${e.purposes.map(purposeName).join(", ")})` : ""}
            {e.organisation ? ` · ${e.organisation}` : e.byPlatform ? ` · ${t("rights.thePlatform")}` : ""}
          </li>
        ))}
      </ul>
    </Fold>
  );
}
