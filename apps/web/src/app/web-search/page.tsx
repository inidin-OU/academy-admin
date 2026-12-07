"use client";

/** Search provider accounts, connection tests and usage budgets. */

import { type SetStateAction, type Dispatch, useState, type FormEvent } from "react";
import { Alert, button, card, field, heading, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { Dialog, FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { Count, Rows, SummaryRow } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { amount, WEB_SEARCH_TABS } from "@/lib/knowledge";

const VENDORS = ["mojeek", "brave"] as const;
type Vendor = (typeof VENDORS)[number];
/** The published prices per 1,000 queries the API also starts with. */
const PRICES: Record<Vendor, number> = { mojeek: 0, brave: 0 };
interface Account {
  id: string;
  name: string;
  vendor: Vendor;
  keyHint: string | null;
  position: number;
  pricePer1000: number | null;
  monthlyBudget: number | null;
  spentThisMonth: number;
  queriesThisMonth: number;
  checkedAt: string | null;
  checkError: string | null;
}
interface Hit {
  url: string;
  title: string;
  snippet: string;
  date: string | null;
}
const load = () => api<{ overview: { search: Account[] } }>("/commons").then((r) => r.overview.search);

/** The platform's web search accounts for the course factory, in the order they answer. */
export default function WebSearchPage() {
  return (
    <Shell>
      <WebSearchBody />
    </Shell>
  );
}

function WebSearchBody() {
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("commons");
  const [tab, setTab] = useTab(WEB_SEARCH_TABS);
  // Adding: null while not, "pick" while the vendor is chosen (step 1), then the vendor whose form shows (step 2).
  const [adding, setAdding] = useState<Vendor | "pick" | null>(null);
  const vendor: Vendor = adding && adding !== "pick" ? adding : "mojeek";
  const edit = useDialog<Account>();
  const ask = useConfirm();
  const [found, setFound] = useState<{ hits: Hit[]; vendor: Vendor | null } | null>(null);

  function move(i: number, by: -1 | 1) {
    const ids = data!.map((a) => a.id);
    [ids[i], ids[i + by]] = [ids[i + by]!, ids[i]!];
    void act(() => api("/search/order", undefined, "PUT", { ids }));
  }
  function tryIt(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFound(null);
    const q = String(new FormData(e.currentTarget).get("q")).trim();
    void act(() => api<{ hits: Hit[]; vendor: Vendor | null }>("/search/try", { q })).then((r) => {
      if (r) setFound(r);
    });
  }
  async function remove(a: Account) {
    if (
      !(await ask.confirm({
        title: t("knowledge.remove"),
        body: t("knowledge.search.removeConfirm", { name: a.name }),
        confirmLabel: t("knowledge.remove"),
        danger: true,
      }))
    )
      return;
    edit.close();
    void act(() => api(`/search/connections/${a.id}`, undefined, "DELETE"));
  }

  if (!data)
    return (
      <>
        <Title title={t("knowledge.search.title")} />
        <Alert text={error} />
      </>
    );
  const a = edit.value;
  return (
    <>
      <Title title={t("knowledge.search.title")} intro={t("knowledge.search.intro")} />
      <Alert text={error} />
      <Tabs
        tabs={WEB_SEARCH_TABS}
        value={tab}
        onPick={setTab}
        label={(k) => t(`knowledge.search.tabs.${k}`)}
        badge={(k) => (k === "accounts" ? <Count n={data.length} warn={data.length === 0} /> : null)}
      />
      {tab === "accounts" && (
        <Panel id="accounts">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900">{t("knowledge.search.accounts", { count: data.length })}</h2>
            {write && (
              <button type="button" className={button} onClick={() => setAdding("pick")}>
                + {t("knowledge.search.add")}
              </button>
            )}
          </div>
          {data.length === 0 && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{t("knowledge.search.none")}</p>
          )}
          <Rows empty={false}>
            {data.map((x, i) => (
              <AccountRow
                key={x.id}
                account={x}
                position={i + 1}
                first={i === 0}
                last={i === data.length - 1}
                write={write}
                busy={busy}
                onMove={(by) => move(i, by)}
                onCheck={() => void act(() => api(`/search/connections/${x.id}/check`, {}))}
                onEdit={() => edit.show(x)}
              />
            ))}
          </Rows>
        </Panel>
      )}
      {tab === "try" && (
        <Panel id="try">
          <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
            <h2 className={heading}>{t("knowledge.search.tryTitle")}</h2>
            <p className="text-slate-500">{t("knowledge.search.tryHint")}</p>
            <form onSubmit={tryIt} className="flex flex-wrap gap-2">
              <input
                className={`${field} flex-1`}
                name="q"
                required
                minLength={2}
                maxLength={300}
                aria-label={t("knowledge.search.query")}
                placeholder={t("knowledge.search.query")}
                disabled={!write}
              />
              <button className={button} disabled={!write || busy || data.length === 0}>
                {t("knowledge.search.submit")}
              </button>
            </form>
            {found &&
              (found.hits.length === 0 ? (
                <p className="text-slate-500">{t("knowledge.search.noHits")}</p>
              ) : (
                <div className="space-y-2">
                  {found.vendor && (
                    <p className="text-slate-500">
                      {t("knowledge.search.by", { vendor: t(`knowledge.search.vendors.${found.vendor}`) })}
                    </p>
                  )}
                  <ol className="space-y-2">
                    {found.hits.map((h) => (
                      <li key={h.url}>
                        <a className="font-medium underline" href={h.url} target="_blank" rel="noreferrer noopener">
                          {h.title || h.url}
                        </a>
                        <span className="block break-all text-xs text-slate-500">
                          {h.url}
                          {h.date && ` · ${h.date}`}
                        </span>
                        {h.snippet && <span className="block text-slate-600">{h.snippet}</span>}
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
          </section>
        </Panel>
      )}

      {/* Adding, step 1: which search service. */}
      {vendorDialog(write, adding, setAdding)}
      {/* Adding, step 2: the key, a name, the price and a budget. */}
      <FormDialog
        open={write && !!adding && adding !== "pick"}
        onClose={() => setAdding(null)}
        size="lg"
        title={t("knowledge.search.adding", { vendor: t(`knowledge.search.vendors.${vendor}`) })}
        description={t("knowledge.search.step", { step: 2, of: 2 })}
        submitLabel={t("knowledge.search.create")}
        footerStart={
          <button type="button" className={quiet} onClick={() => setAdding("pick")}>
            {t("ui.back")}
          </button>
        }
        onSubmit={async (f) => {
          const name = String(f.get("name") ?? "").trim();
          await api("/search/connections", {
            vendor,
            apiKey: String(f.get("apiKey")).trim(),
            ...(name ? { name } : {}),
            pricePer1000: amount(f.get("price")),
            monthlyBudget: amount(f.get("budget")),
          });
          await reload();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            {t("knowledge.search.apiKey")}
            <input
              className={field}
              name="apiKey"
              type="password"
              autoComplete="off"
              spellCheck={false}
              required
              minLength={8}
              maxLength={500}
            />
            <span className="text-slate-500">{t("knowledge.search.apiKeyHint")}</span>
          </label>
          <label className="grid gap-1">
            {t("knowledge.search.name")}
            <input className={field} name="name" maxLength={80} />
            <span className="text-slate-500">{t("knowledge.search.nameHint")}</span>
          </label>
          <label className="grid gap-1">
            {t("knowledge.search.price")}
            <input
              key={vendor}
              className={`${field} w-32`}
              name="price"
              type="number"
              min={0}
              step="0.01"
              defaultValue={PRICES[vendor]}
            />
            <span className="text-slate-500">{t("knowledge.search.priceHint")}</span>
          </label>
          <label className="grid gap-1">
            {t("knowledge.search.budget")}
            <input className={`${field} w-32`} name="budget" type="number" min={0} step="0.01" />
            <span className="text-slate-500">{t("knowledge.search.budgetHint")}</span>
          </label>
        </div>
      </FormDialog>
      {/* Changing an account; removing it is here too. */}
      {editSearchAccount({ edit, a, write, busy, remove, reload })}
      {ask.element}
    </>
  );
}

function editSearchAccount({
  edit,
  a,
  write,
  busy,
  remove,
  reload,
}: {
  edit: ReturnType<typeof useDialog<Account>>;
  a: Account | null;
  write: boolean;
  busy: boolean;
  remove: (a: Account) => Promise<void>;
  reload: () => Promise<void>;
}) {
  return (
    <FormDialog
      {...edit.props}
      size="lg"
      title={a ? t("knowledge.search.editTitle", { name: a.name }) : ""}
      description={a && t(`knowledge.search.vendors.${a.vendor}`)}
      submitLabel={t("knowledge.save")}
      disabled={!write || busy}
      footerStart={
        a &&
        write && (
          <button type="button" className={quiet} disabled={busy} onClick={() => void remove(a)}>
            {t("knowledge.remove")}
          </button>
        )
      }
      onSubmit={async (f) => {
        if (!a) return;
        const key = String(f.get("apiKey") ?? "").trim();
        await api(`/search/connections/${a.id}`, undefined, "PATCH", {
          name: String(f.get("name")).trim(),
          ...(key ? { apiKey: key } : {}),
          pricePer1000: amount(f.get("price")),
          monthlyBudget: amount(f.get("budget")),
        });
        await reload();
      }}
    >
      {a && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            {t("knowledge.search.name")}
            <input className={field} name="name" required maxLength={80} defaultValue={a.name} disabled={!write} />
          </label>
          <label className="grid gap-1">
            {t("knowledge.search.newKey")}
            <input
              className={field}
              name="apiKey"
              type="password"
              autoComplete="off"
              minLength={8}
              maxLength={500}
              placeholder={t("knowledge.search.newKeyHint")}
              disabled={!write}
            />
            {a.keyHint && (
              <span className="font-mono text-xs text-slate-500">
                {t("knowledge.search.keyHint", { hint: a.keyHint })}
              </span>
            )}
          </label>
          <label className="grid gap-1">
            {t("knowledge.search.price")}
            <input
              className={`${field} w-28`}
              name="price"
              type="number"
              min={0}
              step="0.01"
              defaultValue={a.pricePer1000 ?? ""}
              placeholder={t("knowledge.search.noPrice")}
              disabled={!write}
            />
          </label>
          <label className="grid gap-1">
            {t("knowledge.search.budget")}
            <input
              className={`${field} w-28`}
              name="budget"
              type="number"
              min={0}
              step="0.01"
              defaultValue={a.monthlyBudget ?? ""}
              disabled={!write}
            />
            <span className="text-slate-500">{t("knowledge.search.budgetHint")}</span>
          </label>
        </div>
      )}
    </FormDialog>
  );
}

function vendorDialog(
  write: boolean,
  adding: string | null,
  setAdding: Dispatch<SetStateAction<"pick" | "mojeek" | "brave" | null>>,
) {
  return (
    <Dialog
      open={write && adding === "pick"}
      onClose={() => setAdding(null)}
      title={t("knowledge.search.add")}
      description={t("knowledge.search.step", { step: 1, of: 2 })}
      footer={
        <button type="button" className={quiet} onClick={() => setAdding(null)}>
          {t("knowledge.search.cancel")}
        </button>
      }
    >
      <h3 className="font-semibold">{t("knowledge.search.pickVendor")}</h3>
      <ul className="grid gap-2 sm:grid-cols-2">
        {VENDORS.map((v) => (
          <li key={v}>
            <button
              type="button"
              className="h-full w-full rounded-xl border border-slate-200 px-3 py-2.5 text-left hover:border-brand-500 hover:bg-slate-50"
              onClick={() => setAdding(v)}
            >
              <span className="block font-semibold">{t(`knowledge.search.vendors.${v}`)}</span>
              <span className="block text-xs text-slate-500">
                {t("knowledge.search.vendorPrice", { price: PRICES[v].toFixed(2) })}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/** An account as one row: its place in the order, name, provider, key, this month's use and its last check. */
function AccountRow({
  account: a,
  position,
  first,
  last,
  write,
  busy,
  onMove,
  onCheck,
  onEdit,
}: {
  account: Account;
  position: number;
  first: boolean;
  last: boolean;
  write: boolean;
  busy: boolean;
  onMove: (by: -1 | 1) => void;
  onCheck: () => void;
  onEdit: () => void;
}) {
  const spent = `${t("knowledge.search.usage", { count: a.queriesThisMonth, spent: a.spentThisMonth.toFixed(2) })} ${a.monthlyBudget === null ? `(${t("knowledge.search.noLimit")})` : t("knowledge.search.budgetOf", { budget: a.monthlyBudget.toFixed(2) })}`;
  return (
    <SummaryRow
      title={`${position}. ${a.name}`}
      onOpen={onEdit}
      badges={
        <>
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
            {t(`knowledge.search.vendors.${a.vendor}`)}
          </span>
          {a.checkError && (
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
              {t("knowledge.search.checkFailed", { error: a.checkError })}
            </span>
          )}
        </>
      }
      meta={
        <>
          {a.keyHint && <span className="font-mono">{t("knowledge.search.keyHint", { hint: a.keyHint })} · </span>}
          <span className="tabular-nums">{spent}</span>
          {a.pricePer1000 === null && ` · ${t("knowledge.search.noPrice")}`}
          {!a.checkError && a.checkedAt && ` · ${t("knowledge.search.checkedOk", { date: when(a.checkedAt) })}`}
        </>
      }
      aside={
        <>
          <button
            type="button"
            className={quiet}
            disabled={!write || busy || first}
            onClick={() => onMove(-1)}
            aria-label={t("knowledge.search.up")}
          >
            ↑
          </button>
          <button
            type="button"
            className={quiet}
            disabled={!write || busy || last}
            onClick={() => onMove(1)}
            aria-label={t("knowledge.search.down")}
          >
            ↓
          </button>
          <button type="button" className={quiet} disabled={!write || busy} onClick={onCheck}>
            {t("knowledge.search.check")}
          </button>
          <button type="button" className={quiet} onClick={onEdit}>
            {t("knowledge.edit")}
          </button>
        </>
      }
    />
  );
}
