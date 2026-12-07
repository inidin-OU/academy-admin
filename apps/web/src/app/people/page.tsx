"use client";

/** The people page: finding everyone in every organisation, and one person in a dialog with tabs. */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  noPurpose,
  PurposeBar,
  purposeBody,
  purposeHeaders,
  purposeReady,
  type AccessPurpose,
} from "@/components/access-purpose";
import { PersonActions, type Target } from "@/components/person-actions";
import { AccountFacts, type AccountDetail } from "@/components/platform-account";
import { ProByHand } from "@/components/pro-by-hand";
import { PersonRights } from "@/components/person-rights";
import { AccountModeration } from "@/components/moderation";
import { Alert, button, card, field, heading, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { Dialog } from "@/components/dialog";
import { Fact, Facts, More, Rows, SummaryRow } from "@/components/parts";
import { Panel, Tabs, useLocalTab } from "@/components/tabs";
import { ApiError, read } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

interface Person {
  id: string;
  name: string;
  email: string;
  roles: string[];
  external: boolean;
  hasPassword: boolean;
  twoFactor: boolean;
  connected: string[];
  status: "invited" | "active" | "erased";
  createdAt: string;
  lastSignInAt: string | null;
  organisation: { id: string; slug: string; name: string };
  accountId: string | null;
}
interface Found {
  people: Person[];
}

/**
 * Whom a dialog is open for: a membership, a platform account opened from the ticket it reported
 * (ADR 0022), or only an account's data protection view (from a ticket of someone else's account).
 */
type Open =
  | { kind: "person"; person: Person }
  | { kind: "account"; account: AccountDetail }
  | { kind: "ticket"; accountId: string };

/**
 * Everyone in every organisation: find them, and for support sign them out, help them back in, erase
 * them, or look at their data protection. Every search, view and action states its purpose first (the
 * bar at the top); the console's log keeps it. A platform account isn't searched for here (ADR 0022):
 * support opens it from the ticket it reported, which is then the purpose. Each person is one row; a
 * click opens them in a dialog with their facts, the support actions, data protection and measures.
 */
export default function PeoplePage() {
  return (
    <Shell>
      <PeopleBody />
    </Shell>
  );
}

function PeopleBody() {
  const [access, setAccess] = useState<AccessPurpose>(noPurpose);
  const [q, setQ] = useState("");
  // The search runs with the purpose stated when it was asked for, not with each keystroke in the bar.
  const [asked, setAsked] = useState<{ q: string; access: AccessPurpose } | null>(null);
  // Opened from a ticket: that account, with the ticket as the purpose (a privacy ticket: a data request).
  const [direct, setDirect] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const ticket = p.get("ticket");
    const purpose = p.get("purpose") === "data_request" ? "data_request" : "support_request";
    if (ticket && /^\d{1,10}$/.test(ticket)) setAccess({ accessPurpose: purpose, accessNote: "", ticket });
    const account = p.get("account");
    if (account && /^[0-9a-f-]{36}$/i.test(account)) setDirect(account);
  }, []);
  const load = useCallback(
    () => (asked ? read<Found>("/people", purposeHeaders(asked.access, asked.q)) : Promise.resolve(null)),
    [asked],
  );
  const { data, error, reload } = useData(load);
  const message = useMay("people");
  const ready = purposeReady(access);

  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const term = String(new FormData(e.currentTarget).get("q") ?? "").trim();
    setQ(term);
    setOpen(null);
    setAsked({ q: term, access });
  }
  // The account of the ticket: support's view of it when the ticket is that account's own (the API
  // checks it), else only its data protection view, as before.
  async function openFromTicket(accountId: string) {
    setOpening(null);
    try {
      const { account } = await read<{ account: AccountDetail }>(`/learners/${accountId}`, purposeHeaders(access));
      setOpen({ kind: "account", account });
    } catch (err) {
      if (err instanceof ApiError && (err.status === 403 || err.status === 404)) setOpen({ kind: "ticket", accountId });
      else setOpening(err instanceof ApiError ? err.code : "error");
    }
  }

  return (
    <>
      <Title title={t("people.title")} intro={t("people.intro")} />
      <PurposeBar value={access} onChange={setAccess} />
      {message && <More text={t("people.actionsHint")} />}
      <form onSubmit={search} className="flex flex-wrap gap-2">
        <input
          className={`${field} min-w-72 flex-1`}
          name="q"
          type="search"
          minLength={2}
          maxLength={200}
          defaultValue={q}
          placeholder={t("people.search")}
          aria-label={t("people.search")}
        />
        <button className={button} disabled={!ready}>
          {t("people.find")}
        </button>
      </form>
      <Alert text={error} />

      {direct && (
        <section className={`${card} flex flex-wrap items-center gap-3 px-4 py-3 text-sm`}>
          <h2 className={`${heading} mb-0 flex-1`}>{t("people.fromTicket")}</h2>
          {!ready && <p className="text-slate-500">{t("personActions.purposeFirst")}</p>}
          <button type="button" className={quiet} disabled={!ready} onClick={() => void openFromTicket(direct)}>
            {t("people.openAccount")}
          </button>
          {opening && <Alert text={t("people.openFailed", { error: opening })} />}
        </section>
      )}

      {data && (
        <Rows empty={t("people.none")}>
          {data.people.map((p) => (
            <SummaryRow
              key={p.id}
              title={p.name}
              onOpen={() => setOpen({ kind: "person", person: p })}
              badges={
                <>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                    {t(`people.status.${p.status}` as MessageKey)}
                  </span>
                  {p.external && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{t("people.customer")}</span>
                  )}
                </>
              }
              meta={[
                p.email,
                p.organisation.name,
                p.lastSignInAt
                  ? t("people.lastSignIn", { at: when(p.lastSignInAt) })
                  : t("people.created", { at: when(p.createdAt) }),
              ].join(" · ")}
            />
          ))}
        </Rows>
      )}

      <PersonDialog
        open={open}
        onClose={() => setOpen(null)}
        access={access}
        onAccess={setAccess}
        canWrite={message}
        onDone={() => void reload()}
        onAccount={(account) => setOpen({ kind: "account", account })}
      />
    </>
  );
}

const PERSON_TABS = ["overview", "actions", "pro", "rights", "measures"] as const;

/**
 * One person: their facts, the support actions, data protection and measures, each a tab. The data
 * protection view and the measures are opened with the purpose stated at the top of the page; a new
 * purpose opens them anew.
 */
function PersonDialog({
  open,
  onClose,
  access,
  onAccess,
  canWrite,
  onDone,
  onAccount,
}: {
  open: Open | null;
  onClose: () => void;
  access: AccessPurpose;
  onAccess: (a: AccessPurpose) => void;
  canWrite: boolean;
  onDone: () => void;
  onAccount: (a: AccountDetail) => void;
}) {
  const pro = useMay("learners.support");
  const tabs = open?.kind === "ticket" ? (["rights", "measures"] as const) : PERSON_TABS;
  const [tab, setTab] = useLocalTab<(typeof PERSON_TABS)[number]>(PERSON_TABS);
  const ready = purposeReady(access);
  const key = openKey(open);
  // Opening data protection or the measures is logged with the purpose stated at that moment, so each
  // opens on a click, as before; a new purpose needs the person opened anew.
  const [seen, setSeen] = useState({ rights: false, measures: false });
  // Each opening starts on its first tab.
  useEffect(() => {
    setTab(open?.kind === "ticket" ? "rights" : "overview");
    setSeen({ rights: false, measures: false });
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open)
    return (
      <Dialog open={false} onClose={onClose} title="">
        <span />
      </Dialog>
    );

  const { accountId, title, email, target } = openedFacts(open);
  const shown = visibleTabs(tabs, { canWrite, target, pro, kind: open.kind, accountId });
  const current = shown.includes(tab) ? tab : shown[0]!;

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      size="xl"
      description={email && `${email}${open.kind === "person" ? ` · ${open.person.organisation.name}` : ""}`}
    >
      <div className="space-y-4">
        {!ready && current !== "overview" && <PurposeBar value={access} onChange={onAccess} bare />}
        <Tabs
          prefix="person-"
          tabs={shown}
          value={current}
          onPick={setTab}
          label={(k) => t(`people.dialogTabs.${k}`)}
        />
        {current === "overview" && (
          <Panel prefix="person-" id="overview">
            <Overview open={open} canWrite={canWrite} accountId={accountId} title={title} />
          </Panel>
        )}
        {current === "actions" && target && (
          <Panel prefix="person-" id="actions">
            <More text={t("people.actionsHint")} />
            <PersonActions access={access} onDone={onDone} target={target} />
          </Panel>
        )}
        {current === "pro" && open.kind === "account" && (
          <Panel prefix="person-" id="pro">
            <ProPanel detail={open.account} access={access} onAccount={onAccount} />
          </Panel>
        )}
        {current === "rights" && accountId && (
          <Panel prefix="person-" id="rights">
            {seen.rights ? (
              <PersonRights key={accountId} accountId={accountId} access={access} />
            ) : (
              <OpenWith ready={ready} label={t("people.rights")} onOpen={() => setSeen({ ...seen, rights: true })} />
            )}
          </Panel>
        )}
        {current === "measures" && accountId && (
          <Panel prefix="person-" id="measures">
            {seen.measures ? (
              <AccountModeration key={accountId} accountId={accountId} access={access} />
            ) : (
              <OpenWith
                ready={ready}
                label={t("people.measures")}
                onOpen={() => setSeen({ ...seen, measures: true })}
              />
            )}
          </Panel>
        )}
      </div>
    </Dialog>
  );
}

/** Before data protection or the measures open: the purpose first, then a click. */
function OpenWith({ ready, label, onOpen }: { ready: boolean; label: string; onOpen: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <button type="button" className={button} disabled={!ready} onClick={onOpen}>
        {label}
      </button>
      {!ready && <span className="text-slate-500">{t("personActions.purposeFirst")}</span>}
    </div>
  );
}

/** The key of an opening, so each starts on its first tab: the person's, the account's or the ticket's account. */
function openKey(open: Open | null): string {
  return open?.kind === "person"
    ? open.person.id
    : open?.kind === "account"
      ? open.account.accountId
      : (open?.accountId ?? "");
}

/** What the dialog shows of an opening: its account, title, email, and whom the support actions act on. */
function openedFacts(open: Open) {
  const accountId =
    open.kind === "person" ? open.person.accountId : open.kind === "account" ? open.account.accountId : open.accountId;
  const title =
    open.kind === "person"
      ? open.person.name
      : open.kind === "account"
        ? open.account.name || open.account.email
        : t("people.fromTicket");
  const email = open.kind === "person" ? open.person.email : open.kind === "account" ? open.account.email : null;
  const target: Target | null = targetOf(open);
  return { accountId, title, email, target };
}

/** Whom the support actions act on: the membership, the platform account, or nobody for a ticket's account. */
function targetOf(open: Open): Target | null {
  return open.kind === "person"
    ? {
        kind: "people",
        id: open.person.id,
        name: open.person.name,
        email: open.person.email,
        organisation: open.person.organisation.name,
        account: !!open.person.accountId,
        twoFactor: open.person.twoFactor,
        erased: open.person.status === "erased",
      }
    : open.kind === "account"
      ? {
          kind: "learners",
          id: open.account.accountId,
          name: open.account.name || open.account.email,
          email: open.account.email,
          account: true,
          twoFactor: open.account.twoFactor,
          erased: false,
        }
      : null;
}

/** What decides which tabs show: the right to act, the action target, Pro by hand, the opening's kind, its account. */
interface TabRights {
  canWrite: boolean;
  target: Target | null;
  pro: boolean;
  kind: Open["kind"];
  accountId: string | null;
}

/** The tabs shown: actions for those who act on someone not erased, Pro for an account, the rest with an account. */
function visibleTabs(tabs: readonly string[], { canWrite, target, pro, kind, accountId }: TabRights) {
  return (tabs as readonly string[]).filter((k) =>
    k === "actions"
      ? canWrite && target && !target.erased
      : k === "pro"
        ? pro && kind === "account"
        : k === "rights" || k === "measures"
          ? !!accountId
          : true,
  ) as (typeof PERSON_TABS)[number][];
}

/** The overview tab: a membership's facts or an account's, and writing to them. */
function Overview({
  open,
  canWrite,
  accountId,
  title,
}: {
  open: Open;
  canWrite: boolean;
  accountId: string | null;
  title: string;
}) {
  return (
    <>
      {open.kind === "person" && (
        <Facts>
          <Fact label={t("people.organisation")}>{open.person.organisation.name}</Fact>
          <Fact label={t("people.roles")}>{open.person.roles.join(", ") || "—"}</Fact>
          <Fact label={t("people.signIn")}>
            {[
              open.person.accountId ? null : t("people.noAccount"),
              open.person.hasPassword ? t("people.password") : null,
              open.person.twoFactor ? t("people.twoFactor") : null,
              open.person.connected.length
                ? t("people.connected", { providers: open.person.connected.join(", ") })
                : null,
            ]
              .filter(Boolean)
              .join(" · ") || "—"}
          </Fact>
          <Fact label={t("people.statusLabel")}>
            {t(`people.status.${open.person.status}` as MessageKey)}
            {open.person.external && ` · ${t("people.customer")}`}
          </Fact>
          <Fact label={t("people.lastSignInLabel")}>{when(open.person.lastSignInAt)}</Fact>
          <Fact label={t("people.createdLabel")}>{when(open.person.createdAt)}</Fact>
        </Facts>
      )}
      {open.kind === "account" && <AccountFacts a={open.account} />}
      {canWrite && accountId && !(open.kind === "person" && open.person.status === "erased") && (
        <Link className={`${quiet} inline-block`} href={`/messages?to=${accountId}&name=${encodeURIComponent(title)}`}>
          {t("people.write")}
        </Link>
      )}
    </>
  );
}

/** The Pro tab of a platform account: Pro given by hand, and the account read again once it is saved. */
function ProPanel({
  detail,
  access,
  onAccount,
}: {
  detail: AccountDetail;
  access: AccessPurpose;
  onAccount: (a: AccountDetail) => void;
}) {
  return (
    <ProByHand
      path={`/learners/${detail.accountId}/plan`}
      extra={purposeBody(access)}
      state={detail}
      name={detail.name || detail.email}
      onDone={async () => {
        const { account } = await read<{ account: AccountDetail }>(
          `/learners/${detail.accountId}`,
          purposeHeaders(access),
        );
        onAccount(account);
      }}
    />
  );
}
