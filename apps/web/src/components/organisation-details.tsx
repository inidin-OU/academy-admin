"use client";

import { useState } from "react";
import { Alert, button, field, number, quiet, useMay, when } from "@/components/shell";
import { api, ApiError, read } from "@/lib/api";
import {
  noPurpose,
  PurposeBar,
  purposeBody,
  purposeHeaders,
  purposeReady,
  type AccessPurpose,
} from "@/components/access-purpose";
import { useInstruction } from "@/components/person-actions";
import { dayOrDate } from "@/lib/dates";
import { errorText, t, type MessageKey } from "@/lib/i18n";
import { OrganisationContracts } from "@/components/organisation-contracts";
import { OrganisationPlanPanel } from "@/components/organisation-plan";
import { ConfirmDialog, Dialog, FormDialog, useDialog, type DialogState } from "@/components/dialog";
import { Count, Fact, Facts, Rows, SummaryRow } from "@/components/parts";
import { Panel, Tabs, useLocalTab } from "@/components/tabs";
import { OrganisationKnowledge, type KnowledgeOrg } from "@/components/organisation-knowledge";
import { OrganisationReviewModel } from "@/components/organisation-review-model";
import { AiQuotaEdit, aiQuotaLine } from "@/components/organisation-ai-quota";
import { OrganisationLab } from "@/components/organisation-lab";

/*
 * One organisation's details on Operations → Organisations, in a dialog with a tab per area. Each
 * role sees the tabs and fields of the functions it holds (the API's organisation-list.ts).
 */
export interface Org {
  id: string;
  slug: string;
  name: string;
  createdAt: string;
  /** Its time zone as a customer: its plan month and its deadlines count in it (the portal's ADR 0535). */
  timeZone?: string;
  // The fields below a function's comment come only to roles that hold it (the API's organisation-list.ts).
  // organisations.aiQuota:
  aiDailyTokenBudget?: number | null;
  aiDailyBudgetEur?: number | null;
  aiTokensToday?: number;
  aiTokens30d?: number;
  // organisations (operations):
  knowledgeSources?: boolean;
  knowledgeAllowed?: boolean;
  /** Its administrators build their own lab images, for its own lab nodes (the portal's ADR 0493 K5). */
  labImagesAllowed?: boolean;
  /** Its own lab nodes (not removed): only there its own images run (plan E7). */
  labNodes?: number;
  knowledgeLimits?: { documents: number | null; storageMb: number | null; fileReadsPerDay: number | null };
  knowledgeUsage?: { documents: number; storageBytes: number; fileReadsToday: number };
  companySignIns?: { id: string; name: string; provider: string; active: boolean; domains: string[] }[];
  // organisations.owner:
  owner?: { id: string; name: string; email: string } | null;
  people: number;
  active30d: number;
  lastSignInAt: string | null;
  coursesPublished: number;
  plan: { plan: string; source: "manual" | "subscription" | "free"; until: string | null; beta?: boolean };
  /**
   * Whom it trains (the portal's ADR 0485): its own people only, or outsiders too. The organisation
   * chooses it itself in the portal; confirmed when a global administrator set it (null: derived from
   * its data when the choice came, not yet confirmed).
   */
  audience: "internal" | "external";
  audienceSetAt: string | null;
}

/** Internal or external, as a badge on the organisation's line. */
export function AudienceBadge({ o }: { o: Pick<Org, "audience"> }) {
  const external = o.audience === "external";
  return (
    <span className={`rounded px-1.5 py-0.5 text-xs ${external ? "bg-sky-100 text-sky-800" : "bg-slate-100"}`}>
      {t(`organisations.audience.${o.audience}`)}
    </span>
  );
}

export type Act = <R>(fn: () => Promise<R>) => Promise<R | undefined>;
const TABS = ["overview", "ai", "lab", "signIns", "plan", "contracts"] as const;

/** An organisation's Overview: the owner and the AI tokens only for those who may see them (the API leaves them out). */
function OverviewFacts({ o, changeOwner }: { o: Org; changeOwner: (() => void) | null }) {
  return (
    <Facts>
      <Fact label={t("organisations.created")}>{when(o.createdAt)}</Fact>
      <Fact label={t("organisations.lastSignIn")}>{when(o.lastSignInAt)}</Fact>
      {o.timeZone && <Fact label={t("organisations.timeZone")}>{o.timeZone}</Fact>}
      {o.aiTokensToday !== undefined && (
        <Fact label={t("organisations.aiTokens")}>
          <span className="tabular-nums">
            {t("organisations.aiTokensLine", {
              today: number.format(o.aiTokensToday),
              month: number.format(o.aiTokens30d ?? 0),
            })}
          </span>
        </Fact>
      )}
      <Fact label={t("organisations.planLabel")}>
        {t(`organisations.plans.${o.plan.plan}` as MessageKey)} ·{" "}
        {t(
          `organisations.planSources.${o.plan.source === "manual" && o.plan.beta ? "beta" : o.plan.source}` as MessageKey,
        )}
        {o.plan.until && ` · ${t("organisations.until", { date: dayOrDate(o.plan.until) })}`}
      </Fact>
      <Fact label={t("organisations.audience.label")}>
        {t(`organisations.audience.${o.audience}Line`)} ·{" "}
        {o.audienceSetAt ? (
          t("organisations.audience.confirmed", { date: when(o.audienceSetAt) })
        ) : (
          <span className="text-amber-800">{t("organisations.audience.unconfirmed")}</span>
        )}
      </Fact>
      {o.owner !== undefined && (
        <Fact label={t("organisations.owner")}>
          <span className="flex flex-wrap items-center gap-2">
            <span className={o.owner ? "" : "text-amber-800"}>
              {o.owner ? `${o.owner.name} · ${o.owner.email}` : t("organisations.noOwner")}
            </span>
            {changeOwner && (
              <button type="button" className={quiet} onClick={changeOwner}>
                {t("organisations.changeOwner")}
              </button>
            )}
          </span>
        </Fact>
      )}
    </Facts>
  );
}

/** Each role sees the tabs of the functions it holds (the API's permissions.ts); the others are operations'. */
function tabsFor(may: { org: boolean; quota: boolean; review: boolean; plan: boolean }) {
  const shows = { overview: true, ai: may.org || may.quota || may.review, plan: may.plan };
  return TABS.filter((k) => (k in shows ? shows[k as keyof typeof shows] : may.org));
}

export function Details({
  org: o,
  fallbackBudget,
  busy,
  act,
  reload,
  error,
}: {
  org: Org;
  fallbackBudget: number | null;
  busy: boolean;
  act: Act;
  reload: () => Promise<void>;
  error: string | null;
}) {
  const may = {
    org: useMay("organisations", "read"),
    orgWrite: useMay("organisations"),
    owner: useMay("organisations.owner"),
    quota: useMay("organisations.aiQuota", "read"),
    quotaWrite: useMay("organisations.aiQuota"),
    review: useMay("organisations.reviewModel", "read"),
    reviewWrite: useMay("organisations.reviewModel"),
    plan: useMay("organisations.plan", "read"),
    planWrite: useMay("organisations.plan"),
  };
  const tabs = tabsFor(may);
  const [tab, setTab] = useLocalTab(tabs);
  const owner = useDialog();
  const off = useDialog<{ id: string; name: string }>();
  const base = `/organisations/${o.id}`;

  return (
    <div className="space-y-4">
      <Alert text={error} />
      <Tabs
        prefix="org-"
        tabs={tabs}
        value={tab}
        onPick={setTab}
        label={(k) => t(`organisations.tabs.${k}`)}
        badge={(k) => (k === "signIns" ? <Count n={o.companySignIns?.length ?? 0} /> : null)}
      />

      {tab === "overview" && (
        <Panel prefix="org-" id="overview">
          <OverviewFacts o={o} changeOwner={may.owner ? () => owner.show() : null} />
          <ChooseOwner dialog={owner} org={o} onDone={reload} />
        </Panel>
      )}

      {tab === "ai" && (
        <Panel prefix="org-" id="ai">
          {may.quota && (
            <>
              <h3 className="font-semibold">{t("organisations.aiBudget")}</h3>
              <Facts>
                <Fact label={t("organisations.aiBudget")}>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="tabular-nums">{aiQuotaLine(o, fallbackBudget)}</span>
                    {may.quotaWrite && <AiQuotaEdit org={o} fallback={fallbackBudget} onSaved={reload} />}
                  </span>
                </Fact>
              </Facts>
            </>
          )}
          {may.org && (
            <OrganisationKnowledge
              org={o as KnowledgeOrg}
              busy={busy}
              act={act}
              reload={reload}
              canWrite={may.orgWrite}
            />
          )}
          {may.review && <OrganisationReviewModel orgId={o.id} canWrite={may.reviewWrite} />}
        </Panel>
      )}

      {tab === "lab" && (
        <Panel prefix="org-" id="lab">
          <OrganisationLab
            org={o as Parameters<typeof OrganisationLab>[0]["org"]}
            busy={busy}
            act={act}
            canWrite={may.orgWrite}
          />
        </Panel>
      )}

      {tab === "signIns" && (
        <Panel prefix="org-" id="signIns">
          <Rows empty={t("organisations.noSignIns")}>
            {(o.companySignIns ?? []).map((c) => (
              <SummaryRow
                key={c.id}
                title={c.name}
                meta={`${c.provider} · ${c.domains.join(", ") || "—"}`}
                aside={
                  c.active ? (
                    may.orgWrite && (
                      <button
                        type="button"
                        className={quiet}
                        disabled={busy}
                        onClick={() => off.show({ id: c.id, name: c.name })}
                      >
                        {t("organisations.deactivate")}
                      </button>
                    )
                  ) : (
                    <span className="text-slate-500">{t("organisations.inactive")}</span>
                  )
                }
              />
            ))}
          </Rows>
          <ConfirmDialog
            {...off.props}
            danger
            title={t("organisations.deactivateTitle", { name: off.value?.name ?? "" })}
            confirmLabel={t("organisations.deactivate")}
            onConfirm={async () => {
              await api(`${base}/sign-ins/${off.value!.id}/deactivate`, {});
              await reload();
            }}
          />
        </Panel>
      )}

      {tab === "plan" && (
        <Panel prefix="org-" id="plan">
          <OrganisationPlanPanel
            orgId={o.id}
            name={o.name}
            current={o.plan}
            manual={null}
            write={may.planWrite}
            onSaved={reload}
          />
        </Panel>
      )}

      {tab === "contracts" && (
        <Panel prefix="org-" id="contracts">
          <OrganisationContracts orgId={o.id} canWrite={may.orgWrite} />
        </Panel>
      )}
    </div>
  );
}

/**
 * Another owner: listing the organisation's people states why, as People does (the purpose goes as
 * headers), then one of them is made owner.
 */
function ChooseOwner({ dialog, org, onDone }: { dialog: DialogState; org: Org; onDone: () => Promise<void> }) {
  const [people, setPeople] = useState<{ id: string; name: string; email: string }[] | null>(null);
  const [access, setAccess] = useState<AccessPurpose>(noPurpose);
  const [listError, setListError] = useState<string | null>(null);
  // Making someone its global administrator: on the organisation's instruction, with a fresh second step (the portal's ADR 0433).
  const instruction = useInstruction(true, access, "nested");
  const base = `/organisations/${org.id}`;
  const listPeople = () => {
    setListError(null);
    void read<{ people: { id: string; name: string; email: string }[] }>(`${base}/people`, purposeHeaders(access)).then(
      (r) => setPeople(r.people),
      (err: unknown) => setListError(errorText(err instanceof ApiError ? err.code : "error")),
    );
  };
  const close = () => {
    setPeople(null);
    dialog.close();
  };
  if (people === null) {
    return (
      <Dialog
        open={dialog.open}
        onClose={close}
        title={t("organisations.ownerTitle", { name: org.name })}
        size="lg"
        footer={
          <>
            <button type="button" className={quiet} onClick={close}>
              {t("ui.cancel")}
            </button>
            <button type="button" className={button} disabled={!purposeReady(access)} onClick={listPeople}>
              {t("organisations.listPeople")}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <PurposeBar value={access} onChange={setAccess} bare />
          <Alert text={listError} />
        </div>
      </Dialog>
    );
  }
  return (
    <FormDialog
      open={dialog.open}
      onClose={close}
      title={t("organisations.ownerTitle", { name: org.name })}
      size="lg"
      submitLabel={t("organisations.makeOwner")}
      disabled={!people.length || !instruction.ready}
      onSubmit={async (f) => {
        await api(`${base}/owner`, undefined, "PUT", {
          userId: String(f.get("userId")),
          ...purposeBody(access),
          ...instruction.body,
        });
        setPeople(null);
        await onDone();
      }}
    >
      {instruction.fields}
      <label className="grid gap-1">
        {t("organisations.owner")}
        <select name="userId" className={field} required autoFocus>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.email}
            </option>
          ))}
        </select>
      </label>
    </FormDialog>
  );
}
