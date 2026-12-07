"use client";

import { useCallback, useState, type FormEvent } from "react";
import { noPurpose } from "@/components/access-purpose";
import { PersonActions } from "@/components/person-actions";
import { ProByHand } from "@/components/pro-by-hand";
import { Alert, button, field, number, quiet, Shell, Title, useData, useMay, when } from "@/components/shell";
import { Dialog } from "@/components/dialog";
import { More, Rows, SummaryRow } from "@/components/parts";
import { AccountBadges, AccountFacts, type AccountDetail, type PlatformAccount } from "@/components/platform-account";
import { Panel, Tabs, useLocalTab } from "@/components/tabs";
import { api, read } from "@/lib/api";
import { t } from "@/lib/i18n";

interface List {
  accounts: PlatformAccount[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * The platform's accounts (ADR 0022): everyone who registered on the platform without an
 * organisation, with what they gave at registration. Administrators and auditors look without a
 * purpose, and looking isn't logged; an administrator acts on an account here (basic administration),
 * and each action is logged. Organisations' members aren't here.
 */
export default function AccountsPage() {
  return (
    <Shell>
      <AccountsBody />
    </Shell>
  );
}

function AccountsBody() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const load = useCallback(
    () => read<List>(`/accounts?page=${page}`, q ? { "x-academy-search": encodeURIComponent(q) } : {}),
    [q, page],
  );
  const { data, error } = useData(load);
  const [open, setOpen] = useState<PlatformAccount | null>(null);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setQ(String(new FormData(e.currentTarget).get("q") ?? "").trim());
    setPage(1);
  }

  return (
    <>
      <Title title={t("accounts.title")} intro={t("accounts.intro")} />
      <form onSubmit={search} className="flex flex-wrap gap-2">
        <input
          className={`${field} min-w-72 flex-1`}
          name="q"
          type="search"
          maxLength={200}
          placeholder={t("accounts.search")}
          aria-label={t("accounts.search")}
        />
        <button className={button}>{t("accounts.find")}</button>
      </form>
      <Alert text={error} />
      {data && (
        <p className="text-sm text-slate-600">
          {q
            ? t("accounts.found", { total: number.format(data.total) })
            : t("accounts.total", { total: number.format(data.total) })}
        </p>
      )}
      {data && (
        <Rows empty={t("accounts.none")}>
          {data.accounts.map((a) => (
            <SummaryRow
              key={a.accountId}
              title={a.name || a.email}
              onOpen={() => setOpen(a)}
              badges={<AccountBadges a={a} />}
              meta={`${a.email} · ${t("accounts.registered", { at: when(a.createdAt) })}`}
            />
          ))}
        </Rows>
      )}
      {data && pages > 1 && (
        <div className="flex items-center gap-3 text-sm">
          <button type="button" className={quiet} disabled={page <= 1} onClick={() => setPage(page - 1)}>
            {t("accounts.previous")}
          </button>
          <span className="text-slate-600">{t("accounts.page", { page, pages })}</span>
          <button type="button" className={quiet} disabled={page >= pages} onClick={() => setPage(page + 1)}>
            {t("accounts.next")}
          </button>
        </div>
      )}
      <Dialog
        open={!!open}
        onClose={() => setOpen(null)}
        size="xl"
        title={open ? open.name || open.email : ""}
        description={open?.email}
      >
        {open && <AccountDetailView key={open.accountId} id={open.accountId} />}
      </Dialog>
    </>
  );
}

const TABS = ["overview", "actions", "pro"] as const;

/** One account: what it registered with; for an administrator the actions and Pro by hand. */
function AccountDetailView({ id }: { id: string }) {
  const load = useCallback(() => api<{ account: AccountDetail }>(`/accounts/${id}`), [id]);
  const { data, error, reload } = useData(load);
  const admin = useMay("accounts");
  const shown = TABS.filter((k) => k === "overview" || admin);
  const [tab, setTab] = useLocalTab(TABS, "overview");
  const a = data?.account;
  return (
    <div className="space-y-4">
      <Alert text={error} />
      {a && (
        <>
          <Tabs prefix="account-" tabs={shown} value={tab} onPick={setTab} label={(k) => t(`accounts.tabs.${k}`)} />
          {tab === "overview" && (
            <Panel prefix="account-" id="overview">
              <AccountFacts a={a} />
            </Panel>
          )}
          {tab === "actions" && admin && (
            <Panel prefix="account-" id="actions">
              <More text={t("accounts.actionsHint")} />
              <PersonActions
                access={noPurpose}
                onDone={() => void reload()}
                target={{
                  kind: "accounts",
                  id: a.accountId,
                  name: a.name || a.email,
                  email: a.email,
                  account: true,
                  twoFactor: a.twoFactor,
                  erased: false,
                }}
              />
            </Panel>
          )}
          {tab === "pro" && admin && (
            <Panel prefix="account-" id="pro">
              <ProByHand path={`/accounts/${a.accountId}/plan`} state={a} name={a.name || a.email} onDone={reload} />
            </Panel>
          )}
        </>
      )}
    </div>
  );
}
