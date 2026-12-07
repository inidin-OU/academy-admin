"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Alert, button, field, number, Shell, Title, useMay, useData } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { Dialog, FormDialog, useDialog, type DialogState } from "@/components/dialog";
import { Count, ListToolbar, matches, More, Rows, SummaryRow } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { AudienceBadge, Details, type Org } from "@/components/organisation-details";
import { loadSignups, OrganisationSignups, waitingCount } from "@/components/organisation-signups";
import { AccountFigures } from "@/components/platform-account";
import { ORGANISATION_TABS } from "@/lib/menu";
import { runJob } from "@/lib/jobs";

interface List {
  organisations: Org[];
  defaultAiDailyTokenBudget: number | null;
  operationMode: "saas" | "single";
  canCreate: boolean;
}
const load = () => api<List>("/organisations");

/** Every organisation on the platform, and what the platform team sets for it. */
export default function OrganisationsPage() {
  return (
    <Shell>
      <OrganisationsBody />
    </Shell>
  );
}

function OrganisationsBody() {
  const { data, error, busy, act, reload } = useData(load);
  const signups = useData(loadSignups);
  const [page, setPage] = useTab(ORGANISATION_TABS);
  const write = useMay("organisations");
  const create = useDialog();
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  // ?id= opens an organisation, as a link from elsewhere names it.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("id");
    if (id) setOpen(id);
  }, []);
  const shown = data?.organisations.filter((o) => matches(filter, o.name, o.slug));
  const org = data?.organisations.find((o) => o.id === open);

  return (
    <>
      <Title
        title={t("organisations.title")}
        intro={t("organisations.intro")}
        meta={
          data && (
            <>
              {t(data.operationMode === "single" ? "organisations.mode.single" : "organisations.mode.saas")}{" "}
              <Link className="text-brand-600 hover:underline" href="/operator">
                {t("organisations.mode.change")}
              </Link>
            </>
          )
        }
        actions={
          data &&
          write &&
          data.canCreate && (
            <button type="button" className={button} onClick={() => create.show()}>
              + {t("organisations.newButton")}
            </button>
          )
        }
      />
      <AccountFigures />
      <Tabs
        tabs={ORGANISATION_TABS}
        value={page}
        onPick={setPage}
        label={(k) => t(`organisationSignups.tabs.${k}`)}
        badge={(k) => (k === "signups" ? <Count n={waitingCount(signups.data)} warn /> : null)}
      />
      {page === "signups" && (
        <Panel id="signups">
          <OrganisationSignups data={signups.data} error={signups.error} reload={signups.reload} />
        </Panel>
      )}
      {page === "organisations" && (
        <Panel id="organisations">
          <Alert text={error} />
          {data && write && data.canCreate && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {t("organisations.create.singleNone")}
            </p>
          )}
          <NewOrganisation dialog={create} onDone={reload} />
          <ListToolbar
            search={{ value: filter, onChange: setFilter, placeholder: t("organisations.search") }}
            count={shown?.length}
          />
          {shown && (
            <Rows>
              {shown.map((o) => (
                <SummaryRow
                  key={o.id}
                  title={o.name}
                  onOpen={() => setOpen(o.id)}
                  badges={
                    <>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                        {t(`organisations.plans.${o.plan.plan}` as MessageKey)}
                      </span>
                      <AudienceBadge o={o} />
                      {o.owner === null && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">
                          {t("organisations.noOwner")}
                        </span>
                      )}
                    </>
                  }
                  meta={`${o.slug} · ${t("organisations.peopleLine", { people: number.format(o.people), active: number.format(o.active30d), courses: number.format(o.coursesPublished) })}`}
                />
              ))}
            </Rows>
          )}
        </Panel>
      )}
      <Dialog
        open={!!org}
        onClose={() => setOpen(null)}
        title={org?.name ?? ""}
        description={org && `${org.slug} · ${t(`organisations.plans.${org.plan.plan}` as MessageKey)}`}
        size="xl"
      >
        {org && (
          <Details
            key={org.id}
            org={org}
            fallbackBudget={data!.defaultAiDailyTokenBudget}
            busy={busy}
            act={act}
            reload={reload}
            error={error}
          />
        )}
      </Dialog>
    </>
  );
}

/**
 * In a single instance without its organisation, the dialog that creates it with its owner, made by
 * the portal (its organisation_create job); the owner gets an invitation mail. Where organisations
 * sign up themselves the console creates none, and the button isn't there.
 */
function NewOrganisation({ dialog, onDone }: { dialog: DialogState; onDone: () => Promise<void> }) {
  return (
    <FormDialog
      {...dialog.props}
      title={t("organisations.create.title")}
      size="lg"
      submitLabel={t("organisations.create.submit")}
      busyLabel={t("organisations.create.busy")}
      onSubmit={async (f) => {
        const body = Object.fromEntries(
          ["name", "slug", "ownerName", "ownerEmail"].map((k) => [k, String(f.get(k) ?? "").trim()]),
        );
        const { result } = await runJob<{ slug: string; invited: boolean }>("/organisations", body);
        await onDone();
        return (
          <p className="rounded-lg bg-emerald-50 px-3 py-2 text-emerald-900">
            {t(result.invited ? "organisations.create.done" : "organisations.create.doneNoMail", { slug: result.slug })}
          </p>
        );
      }}
    >
      <More text={t("organisations.create.hint")} />
      {(["name", "slug", "ownerName", "ownerEmail"] as const).map((k) => (
        <label key={k} className="grid gap-1 sm:grid-cols-[12rem_1fr] sm:items-center">
          <span className="font-medium">{t(`organisations.create.fields.${k}` as MessageKey)}</span>
          <input
            className={field}
            name={k}
            required
            type={k === "ownerEmail" ? "email" : "text"}
            autoFocus={k === "name"}
            pattern={k === "slug" ? "[a-z0-9](?:[a-z0-9-]*[a-z0-9])?" : undefined}
            minLength={k === "slug" ? 3 : k === "name" ? 2 : 1}
            maxLength={k === "slug" ? 63 : 120}
          />
        </label>
      ))}
    </FormDialog>
  );
}
