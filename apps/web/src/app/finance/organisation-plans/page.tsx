"use client";

import { useCallback, useState } from "react";
import { Alert, button, bytes, field, number, Shell, Title, useMay, useData } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { Dialog } from "@/components/dialog";
import { Rows, SummaryRow } from "@/components/parts";
import { OrganisationPlanPanel } from "@/components/organisation-plan";

interface Row {
  tenantId: string;
  name: string;
  slug: string;
  plan: string;
  source: "manual" | "subscription" | "free";
  beta?: boolean;
  learners: number;
  activeLearners: number;
  mediaBytes: number;
  subscriptionStatus: string | null;
  manual: { plan: string; extraPacks: number; until: string | null; note: string } | null;
}

/** Every organisation's plan, this month's active learners and media; a plan given here wins over a subscription. */
export default function OrganisationPlansPage() {
  return (
    <Shell>
      <PlansBody />
    </Shell>
  );
}

function PlansBody() {
  const [q, setQ] = useState("");
  const load = useCallback(() => api<{ organisations: Row[] }>(`/organisation-plans?q=${encodeURIComponent(q)}`), [q]);
  const { data, error, reload } = useData(load);
  const write = useMay("finance");
  const [open, setOpen] = useState<string | null>(null);
  const org = data?.organisations.find((o) => o.tenantId === open);

  return (
    <>
      <Title title={t("orgPlans.title")} intro={t("orgPlans.intro")} />
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(String(new FormData(e.currentTarget).get("q") ?? "").trim());
        }}
      >
        <input
          className={`${field} min-w-64 flex-1`}
          name="q"
          type="search"
          maxLength={200}
          placeholder={t("organisations.search")}
          aria-label={t("organisations.search")}
        />
        <button className={button}>{t("people.find")}</button>
      </form>
      <Alert text={error} />
      {data && (
        <Rows>
          {data.organisations.map((o) => (
            <SummaryRow
              key={o.tenantId}
              title={o.name}
              onOpen={() => setOpen(o.tenantId)}
              badges={
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                  {t(`organisations.plans.${o.plan}` as MessageKey)} ·{" "}
                  {t(`organisations.planSources.${o.source === "manual" && o.beta ? "beta" : o.source}` as MessageKey)}
                </span>
              }
              meta={[
                o.slug,
                t("orgPlans.learners", { used: number.format(o.activeLearners), limit: number.format(o.learners) }),
                bytes(o.mediaBytes),
                o.subscriptionStatus && t("orgPlans.subscription", { status: o.subscriptionStatus }),
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          ))}
        </Rows>
      )}
      <Dialog
        open={!!org}
        onClose={() => setOpen(null)}
        title={org ? t("organisations.planTitle", { name: org.name }) : ""}
        size="lg"
        description={
          org &&
          `${org.slug} · ${t("orgPlans.learners", { used: number.format(org.activeLearners), limit: number.format(org.learners) })} · ${bytes(org.mediaBytes)}`
        }
      >
        {org && (
          <OrganisationPlanPanel
            key={org.tenantId}
            orgId={org.tenantId}
            name={org.name}
            write={write}
            onSaved={reload}
            current={{ plan: org.plan, source: org.source, until: org.manual?.until ?? null, beta: org.beta }}
            manual={org.manual}
          />
        )}
      </Dialog>
    </>
  );
}
