"use client";

/** The permissions, authentication methods and account actions for a console team member. */

import Link from "next/link";
import { type SetStateAction, type Dispatch, useCallback, useState } from "react";
import { useParams } from "next/navigation";
import { Alert, heading, quiet, Shell, Title, useData, useMe, when } from "@/components/shell";
import { ConfirmAgainLine } from "@/components/confirm-again";
import { ConsoleLog } from "@/components/console-log";
import { CopyLine } from "@/components/copy-line";
import { ConfirmDialog, FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { Fact, Facts, More, Rows, SummaryRow } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { RoleChips, RolePicker, StateBadge, type Member } from "@/components/team";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

interface Passkey {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}
type Detail = Member & { openSessions: number };
/** A sign-in help that asks first: where it goes, its button and its question. */
interface Step {
  path: string;
  label: string;
  ask: string;
  danger?: boolean;
}
const TABS = ["overview", "roles", "activity"] as const;

/**
 * One member of the platform team: their roles (global administrators change them, never their own,
 * in a dialog), their sign-in with the help an administrator gives (unlock, a new authenticator or
 * start password, disable, enable: the buttons under the name, each asking first), their passkeys,
 * and what they did in the console or was done to their account. One tab at a time.
 */
export default function MemberPage() {
  return (
    <Shell>
      <MemberBody />
    </Shell>
  );
}

function MemberBody() {
  const { id } = useParams<{ id: string }>();
  const { staff } = useMe();
  const admin = staff.roles.includes("admin");
  const self = id === staff.id;
  const load = useCallback(async () => {
    const [m, p] = await Promise.all([
      api<{ member: Detail }>(`/team/${id}`),
      api<{ passkeys: Passkey[] }>(`/team/${id}/passkeys`),
    ]);
    return { member: m.member, passkeys: p.passkeys };
  }, [id]);
  const { data, error, busy, act, reload } = useData(load);
  const [tab, setTab] = useTab(TABS);
  const [roles, setRoles] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const asking = useDialog<Step>();
  const changing = useDialog();
  const ask = useConfirm();
  // Bumped after each action, so the activity shows it.
  const [round, setRound] = useState(0);
  const step = async (fn: () => Promise<unknown>) => {
    await act(fn);
    setRound((n) => n + 1);
  };

  if (!data) return <Alert text={error} />;
  const m = data.member;
  const changed = [...roles].sort().join() !== [...m.roles].sort().join();
  const startPassword = (password: string) => (
    <div role="status" className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
      <p>{t("team.startPassword", { email: m.email })}</p>
      <CopyLine value={password} label={t("login.password")} large />
    </div>
  );
  const direct = (path: string) => {
    setSaved(false);
    void step(() => api(`/team/${m.id}/${path}`, {}));
  };
  const asked = (s: Step) => {
    setSaved(false);
    asking.show(s);
  };

  return (
    <>
      <Link href="/team" className="text-sm text-brand-600 hover:underline">
        ← {t("team.member.back")}
      </Link>
      <Title
        title={m.name}
        intro={m.email}
        meta={
          <span className="flex flex-wrap items-center gap-2">
            <StateBadge m={m} />
            <RoleChips roles={m.roles} />
          </span>
        }
        actions={admin && <ConfirmAgainLine hint={t("team.confirmHint")} />}
      />
      <Alert text={error} />
      {ask.element}

      {admin && memberActions(self, m, busy, direct, asked)}
      <ConfirmDialog
        {...asking.props}
        title={asking.value?.label ?? ""}
        body={asking.value && <p>{asking.value.ask}</p>}
        confirmLabel={asking.value?.label}
        danger={asking.value?.danger}
        onConfirm={async () => {
          if (!asking.value) return;
          const r = await api<{ startPassword?: string }>(`/team/${m.id}/${asking.value.path}`, {});
          setRound((n) => n + 1);
          await reload();
          // A start password is shown once: it stays in the dialog until Done.
          if (r.startPassword) return startPassword(r.startPassword);
        }}
      />

      <Tabs tabs={TABS} value={tab} onPick={setTab} label={(k) => t(`team.member.tabs.${k}`)} />

      {tab === "overview" && (
        <Panel id="overview">
          <section>
            <h2 className={heading}>{t("team.member.details")}</h2>
            <Facts>
              <Fact label={t("team.member.created")}>{when(m.createdAt)}</Fact>
              <Fact label={t("team.member.lastLogin")}>{m.lastLoginAt ? when(m.lastLoginAt) : t("team.never")}</Fact>
              <Fact label={t("team.member.sessions")}>{m.openSessions}</Fact>
              <Fact label={t("team.member.tokens")}>{m.mcpTokens}</Fact>
            </Facts>
          </section>
          <section className="space-y-2">
            <h2 className={heading}>{t("team.member.passkeys")}</h2>
            <Rows empty={t("team.member.noPasskeys")}>
              {data.passkeys.map((p) => (
                <SummaryRow
                  key={p.id}
                  title={p.name}
                  meta={when(p.lastUsedAt ?? p.createdAt)}
                  aside={
                    admin && (
                      <button
                        type="button"
                        className={quiet}
                        disabled={busy}
                        onClick={() =>
                          void (async () => {
                            if (
                              await ask.confirm({
                                title: t("team.removePasskey"),
                                body: <p>{t("team.removePasskeyConfirm", { name: p.name, person: m.name })}</p>,
                                confirmLabel: t("team.removePasskey"),
                                danger: true,
                              })
                            ) {
                              await step(() => api(`/team/${m.id}/passkeys/${p.id}/remove`, {}));
                            }
                          })()
                        }
                      >
                        {t("team.removePasskey")}
                      </button>
                    )
                  }
                />
              ))}
            </Rows>
            {admin && !self && <More text={t("team.passkeysHint")} />}
          </section>
        </Panel>
      )}

      {tab === "roles" &&
        memberRoles({ m, admin, self, busy, setRoles, setSaved, changing, saved, changed, roles, setRound, reload })}

      {tab === "activity" && (
        <Panel id="activity">
          <More text={t("team.member.activityIntro")} />
          <ConsoleLog key={round} kind="all" person={{ id: m.id, name: m.name }} />
        </Panel>
      )}
    </>
  );
}

function memberRoles({
  m,
  admin,
  self,
  busy,
  setRoles,
  setSaved,
  changing,
  saved,
  changed,
  roles,
  setRound,
  reload,
}: {
  m: Detail;
  admin: boolean;
  self: boolean;
  busy: boolean;
  setRoles: Dispatch<SetStateAction<string[]>>;
  setSaved: Dispatch<SetStateAction<boolean>>;
  changing: ReturnType<typeof useDialog<true>>;
  saved: boolean;
  changed: boolean;
  roles: string[];
  setRound: Dispatch<SetStateAction<number>>;
  reload: () => Promise<void>;
}) {
  return (
    <Panel id="roles">
      <div className="flex flex-wrap items-center gap-3">
        <RoleChips roles={m.roles} />
        {admin && !self && (
          <button
            type="button"
            className={quiet}
            disabled={busy}
            onClick={() => {
              setRoles(m.roles);
              setSaved(false);
              changing.show();
            }}
          >
            {t("team.member.changeRoles")}
          </button>
        )}
        {saved && (
          <span role="status" className="text-sm text-emerald-700">
            {t("team.member.rolesSaved")}
          </span>
        )}
      </div>
      {admin && self && <p className="text-sm text-slate-500">{t("team.member.ownRoles")}</p>}
      {admin && !self && (
        <FormDialog
          {...changing.props}
          title={t("team.member.changeRoles")}
          description={t("team.member.rolesHint")}
          size="lg"
          submitLabel={t("team.member.saveRoles")}
          disabled={!changed || roles.length === 0}
          onSubmit={async () => {
            await api(`/team/${m.id}`, undefined, "PATCH", { roles });
            setSaved(true);
            setRound((n) => n + 1);
            await reload();
          }}
        >
          <RolePicker value={roles} onChange={setRoles} />
        </FormDialog>
      )}
    </Panel>
  );
}

function memberActions(
  self: boolean,
  m: Detail,
  busy: boolean,
  direct: (path: string) => void,
  asked: (s: Step) => void,
) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-medium text-slate-700">{t("team.member.actions")}:</span>
      {self ? (
        <span className="text-slate-500">{t("team.member.ownActions")}</span>
      ) : m.disabled ? (
        <button type="button" className={quiet} disabled={busy} onClick={() => direct("enable")}>
          {t("team.enable")}
        </button>
      ) : (
        <>
          {m.locked && (
            <button type="button" className={quiet} disabled={busy} onClick={() => direct("unlock")}>
              {t("team.unlock")}
            </button>
          )}
          <button
            type="button"
            className={quiet}
            disabled={busy}
            onClick={() =>
              asked({
                path: "reset-second-step",
                label: t("team.resetSecondStep"),
                ask: t("team.resetSecondStepConfirm", { name: m.name }),
              })
            }
          >
            {t("team.resetSecondStep")}
          </button>
          <button
            type="button"
            className={quiet}
            disabled={busy}
            onClick={() =>
              asked({
                path: "reset-password",
                label: t("team.resetPassword"),
                ask: t("team.resetPasswordConfirm", { name: m.name }),
              })
            }
          >
            {t("team.resetPassword")}
          </button>
          <button
            type="button"
            className={quiet}
            disabled={busy}
            onClick={() =>
              asked({
                path: "disable",
                label: t("team.disable"),
                ask: t("team.disableConfirm", { name: m.name }),
                danger: true,
              })
            }
          >
            {t("team.disable")}
          </button>
        </>
      )}
    </div>
  );
}
