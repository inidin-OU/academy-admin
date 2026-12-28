"use client";

/** Messages: the platform team's conversations with organisations, a list and one conversation with its answers. */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Alert, button, card, field, number, Shell, Title, useMay, useData, when } from "@/components/shell";
import { FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { Count, More, Rows } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

interface Summary {
  id: string;
  subject: string;
  person: { accountId: string; name: string; email: string; organisation: string | null };
  lastMessage: { fromTeam: boolean; author: string | null; preview: string; createdAt: string } | null;
  lastMessageAt: string;
  unread: number;
}
interface Detail extends Summary {
  canReply: boolean;
  otherReadAt: string | null;
  messages: { id: string; fromTeam: boolean; author: string | null; body: string; createdAt: string }[];
}
interface Announcement {
  id: string;
  subject: string;
  audience: string;
  organisation: string | null;
  sentBy: string | null;
  sentAt: string;
  recipients: number;
  read: number;
  replied: number;
}
const AUDIENCES = ["everyone", "org_admins", "organisation", "platform_accounts"] as const;
const TABS = ["conversations", "announcements"] as const;
const loadConversations = () => api<{ conversations: Summary[] }>("/messages").then((r) => r.conversations);
const loadAnnouncements = () => api<{ announcements: Announcement[] }>("/announcements").then((r) => r.announcements);

/** The platform team's conversations with people on the platform, and its announcements. */
export default function MessagesPage() {
  return (
    <Shell>
      <MessagesBody />
    </Shell>
  );
}

function MessagesBody() {
  const [tab, setTab] = useTab(TABS);
  const conversations = useData(loadConversations);
  const unread = conversations.data?.reduce((n, c) => n + c.unread, 0);
  const [to, setTo] = useState<{ accountId: string; name: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  // Coming from People or Free learners: a new conversation with that person, in a dialog.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const id = p.get("to");
    if (id) setTo({ accountId: id, name: p.get("name") ?? "" });
  }, []);
  return (
    <>
      <Title title={t("messages.title")} intro={t("messages.intro")} />
      <Tabs
        tabs={TABS}
        value={tab}
        onPick={setTab}
        label={(k) => t(`messages.tabs.${k}`)}
        badge={(k) => (k === "conversations" && unread ? <Count n={unread} warn /> : null)}
      />
      {tab === "conversations" ? (
        <Panel id="conversations">
          <Conversations state={conversations} open={open} setOpen={setOpen} />
        </Panel>
      ) : (
        <Panel id="announcements">
          <Announcements />
        </Panel>
      )}
      <NewConversation
        to={to}
        onClose={() => setTo(null)}
        onStarted={async (id) => {
          await conversations.reload();
          setTab("conversations");
          setOpen(id);
        }}
      />
    </>
  );
}

/** A new conversation, opened with ?to=&name= from People or Free learners. */
function NewConversation({
  to,
  onClose,
  onStarted,
}: {
  to: { accountId: string; name: string } | null;
  onClose: () => void;
  onStarted: (id: string) => Promise<void>;
}) {
  const write = useMay("messages");
  const leave = () => {
    onClose();
    window.history.replaceState(null, "", `/messages${window.location.hash}`);
  };
  return (
    <FormDialog
      open={!!to && write}
      onClose={leave}
      title={t("messages.newTitle", { name: to?.name ?? "" })}
      size="lg"
      submitLabel={t("messages.start")}
      onSubmit={async (f) => {
        const r = await api<{ id: string }>("/messages", {
          recipientAccountId: to!.accountId,
          subject: String(f.get("subject")),
          body: String(f.get("body")),
        });
        window.history.replaceState(null, "", `/messages${window.location.hash}`);
        await onStarted(r.id);
      }}
    >
      <label className="grid gap-1">
        {t("messages.subject")}
        <input className={field} name="subject" required maxLength={200} />
      </label>
      <label className="grid gap-1">
        {t("messages.body")}
        <textarea className={field} name="body" required maxLength={10000} rows={6} />
      </label>
    </FormDialog>
  );
}

function Conversations({
  state,
  open,
  setOpen,
}: {
  state: { data: Summary[] | null; error: string | null };
  open: string | null;
  setOpen: (id: string | null) => void;
}) {
  const { data, error } = state;
  return (
    <>
      <Alert text={error} />
      {data && data.length === 0 && <p className="text-sm text-slate-500">{t("messages.none")}</p>}
      {data && data.length > 0 && (
        <ul className="space-y-2">
          {data.map((c) => (
            <li key={c.id} className={card}>
              <button
                type="button"
                className="flex w-full flex-wrap items-baseline gap-x-3 px-4 py-3 text-left text-sm"
                aria-expanded={open === c.id}
                onClick={() => setOpen(open === c.id ? null : c.id)}
              >
                <span className="font-semibold">{c.subject}</span>
                <span className="text-slate-600">
                  {c.person.name || c.person.email}
                  {c.person.organisation && ` · ${c.person.organisation}`}
                </span>
                {c.unread > 0 && (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
                    {t("messages.unread", { count: number.format(c.unread) })}
                  </span>
                )}
                <span className="text-xs text-slate-400">{when(c.lastMessageAt)}</span>
                {c.lastMessage && open !== c.id && (
                  <p className="w-full truncate text-slate-500">{c.lastMessage.preview}</p>
                )}
              </button>
              {open === c.id && <Conversation id={c.id} />}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Conversation({ id }: { id: string }) {
  const load = useCallback(async () => {
    const { conversation } = await api<{ conversation: Detail }>(`/messages/${id}`);
    // Opened by someone who answers: read for the team (auditors read without marking it).
    // swallow-ok: a mark that didn't go leaves the conversation unread for the team; it is marked at the next opening
    if (conversation.canReply && conversation.unread > 0) await api(`/messages/${id}/read`, {}).catch(() => undefined);
    return conversation;
  }, [id]);
  const { data, error, busy, act } = useData(load);
  function reply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    void act(() => api(`/messages/${id}`, { body: String(new FormData(form).get("body")) })).then((r) => {
      if (r) form.reset();
    });
  }
  if (!data)
    return (
      <div className="border-t border-slate-100 px-4 py-3">
        <Alert text={error} />
      </div>
    );
  return (
    <div className="space-y-3 border-t border-slate-100 px-4 py-3 text-sm">
      <Alert text={error} />
      <ul className="space-y-2">
        {data.messages.map((m) => (
          <li
            key={m.id}
            className={`rounded-lg px-3 py-2 ${m.fromTeam ? "ml-8 bg-slate-100" : "mr-8 border border-slate-200"}`}
          >
            <p className="text-xs text-slate-500">
              {m.fromTeam
                ? `${t("messages.you")} · ${m.author ?? t("messages.platformTeam")}`
                : (m.author ?? data.person.name)}{" "}
              · {when(m.createdAt)}
            </p>
            <p className="whitespace-pre-wrap">{m.body}</p>
          </li>
        ))}
      </ul>
      <p className="text-xs text-slate-500">
        {data.otherReadAt ? t("messages.readByPerson", { at: when(data.otherReadAt) }) : t("messages.notRead")}
      </p>
      {data.canReply ? (
        <form onSubmit={reply} className="grid gap-2">
          <label className="grid gap-1">
            {t("messages.reply")}
            <textarea className={field} name="body" required maxLength={10000} rows={3} />
          </label>
          <div>
            <button className={button} disabled={busy}>
              {t("messages.send")}
            </button>
          </div>
        </form>
      ) : (
        <p className="text-xs text-slate-500">{t("messages.readOnly")}</p>
      )}
    </div>
  );
}

function Announcements() {
  const { data, error, reload } = useData(loadAnnouncements);
  const write = useMay("messages");
  const compose = useDialog();
  const ask = useConfirm();
  const [audience, setAudience] = useState<(typeof AUDIENCES)[number]>("everyone");
  const [orgs, setOrgs] = useState<{ id: string; name: string }[] | null>(null);
  useEffect(() => {
    if (audience === "organisation" && !orgs)
      void api<{ organisations: { id: string; name: string }[] }>("/messages/organisations").then(
        (r) => setOrgs(r.organisations),
        () => setOrgs([]),
      );
  }, [audience, orgs]);

  // Asks the same question as before it sends; how many it reached shows in the dialog.
  async function send(f: FormData) {
    if (
      !(await ask.confirm({
        title: t("messages.sendAnnouncement"),
        body: t("messages.sendConfirm"),
        confirmLabel: t("messages.sendAnnouncement"),
      }))
    )
      return false;
    const r = await api<{ recipients: number }>("/announcements", {
      audience,
      subject: String(f.get("subject")),
      body: String(f.get("body")),
      ...(audience === "organisation" ? { tenantId: String(f.get("tenantId")) } : {}),
    });
    await reload();
    return (
      <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
        {t("messages.sent", { count: number.format(r.recipients) })}
      </p>
    );
  }

  return (
    <>
      <Alert text={error} />
      {ask.element}
      {write && (
        <div>
          <button type="button" className={button} onClick={() => compose.show()}>
            + {t("messages.announcement")}
          </button>
        </div>
      )}
      {write && (
        <FormDialog
          {...compose.props}
          title={t("messages.announcement")}
          size="lg"
          submitLabel={t("messages.sendAnnouncement")}
          onSubmit={send}
        >
          <More text={t("messages.announcementHint")} />
          <div className="flex flex-wrap gap-2">
            <label className="grid gap-1">
              {t("messages.audience")}
              <select
                className={field}
                value={audience}
                onChange={(e) => setAudience(e.target.value as (typeof AUDIENCES)[number])}
              >
                {AUDIENCES.map((a) => (
                  <option key={a} value={a}>
                    {t(`messages.audiences.${a}` as MessageKey)}
                  </option>
                ))}
              </select>
            </label>
            {audience === "organisation" && (
              <label className="grid gap-1">
                {t("messages.organisation")}
                <select className={field} name="tenantId" required>
                  {(orgs ?? []).map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <label className="grid gap-1">
            {t("messages.subject")}
            <input className={field} name="subject" required maxLength={200} />
          </label>
          <label className="grid gap-1">
            {t("messages.body")}
            <textarea className={field} name="body" required maxLength={10000} rows={6} />
          </label>
        </FormDialog>
      )}
      {data && (
        <Rows empty={t("messages.noAnnouncements")}>
          {data.map((a) => (
            <li key={a.id} className="px-4 py-3 text-sm">
              <p>
                <span className="font-semibold">{a.subject}</span>{" "}
                <span className="text-xs text-slate-400">
                  {when(a.sentAt)}
                  {a.sentBy && ` · ${t("messages.sentBy", { name: a.sentBy })}`}
                </span>
              </p>
              <p className="text-slate-600">
                {t("messages.announcementLine", {
                  audience: a.organisation
                    ? `${t(`messages.audiences.${a.audience}` as MessageKey)}: ${a.organisation}`
                    : t(`messages.audiences.${a.audience}` as MessageKey),
                  recipients: number.format(a.recipients),
                  read: number.format(a.read),
                  replied: number.format(a.replied),
                })}
              </p>
            </li>
          ))}
        </Rows>
      )}
    </>
  );
}
