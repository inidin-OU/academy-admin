"use client";

/** Support ticket conversations, assignment, replies and history. */

import { useCallback, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Alert, bytes, button, card, field, heading, quiet, Shell, Title, useData, when } from "@/components/shell";
import { Dialog, FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { Fact, Facts, More } from "@/components/parts";
import { TicketBadges, type TicketSummary } from "@/components/tickets";
import { api, ApiError } from "@/lib/api";
import { errorText, t, type MessageKey } from "@/lib/i18n";
import { follow } from "@/lib/jobs";

type Person = { name: string; email: string } | null;
interface Ticket extends TicketSummary {
  context: { page?: string; userAgent?: string };
  ratingComment: string | null;
  messages: {
    id: string;
    side: string;
    body: string;
    internal: boolean;
    createdAt: string;
    author: Person;
    operator: string | null;
    files: { id: string; filename: string; contentType: string; sizeBytes: number }[];
  }[];
  events: { kind: string; value: string | null; at: string; actor: Person; operator: string | null }[];
  canWrite: boolean;
}
interface Canned {
  id: string;
  title: string;
  body: string;
}
/** What became of the reporter's email (a platform job of the portal). */
interface Mail {
  jobId: string | null;
  status: "queued" | "running" | "done" | "failed";
  told: boolean | null;
  code: string | null;
  detail: string | null;
}
const STATUSES = ["new", "open", "waiting", "resolved", "closed"] as const;
const PRIORITIES = ["low", "normal", "high", "urgent"] as const;

/**
 * One ticket of the platform's queue. The conversation with the answer under it is the work; beside it
 * the facts and handling (status, priority, assignee). Prepared answers and merging open in dialogs,
 * the history is folded.
 */
export default function TicketPage() {
  return (
    <Shell>
      <TicketBody />
    </Shell>
  );
}

function TicketBody() {
  const { id } = useParams<{ id: string }>();
  const load = useCallback(async () => {
    const { ticket } = await api<{ ticket: Ticket }>(`/tickets/${id}`);
    const [assignees, replies] = ticket.canWrite
      ? await Promise.all([
          api<{ assignees: { staffId: string; name: string; email: string }[] }>(`/tickets/${id}/assignees`).then(
            (r) => r.assignees,
          ),
          api<{ replies: Canned[] }>("/ticket-replies").then((r) => r.replies),
        ])
      : [[], []];
    return { ticket, assignees, replies };
  }, [id]);
  const { data, error, busy, act, reload } = useData(load);
  const [text, setText] = useState("");
  const [note, setNote] = useState(false);
  const [mail, setMail] = useState<{ news: "reply" | "status"; mail: Mail } | null>(null);
  const canned = useDialog();
  const merging = useDialog();
  const ask = useConfirm();

  /** Shows how the reporter's email went, following the job while the portal is still at it. */
  function track(news: "reply" | "status", m: Mail | null | undefined) {
    if (!m) return setMail(null);
    setMail({ news, mail: m });
    if ((m.status === "queued" || m.status === "running") && m.jobId) {
      follow<{ told?: boolean }>({ id: m.jobId, status: m.status })
        .then((r) => setMail({ news, mail: { ...m, status: "done", told: r.told === true } }))
        .catch((err: unknown) =>
          setMail({ news, mail: { ...m, status: "failed", code: err instanceof ApiError ? err.code : "job_failed" } }),
        );
    }
  }

  if (!data)
    return (
      <>
        <Link href="/tickets" className="text-sm text-slate-600 hover:underline">
          ← {t("tickets.back")}
        </Link>
        <Alert text={error} />
      </>
    );
  const tk = data.ticket;
  const who = (p: Person, operator: string | null, side?: string) =>
    p ? p.name || p.email : (operator ?? (side === "platform" ? t("tickets.sides.platform") : t("tickets.someone")));

  function answer(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void act(() => api<{ mail: Mail | null }>(`/tickets/${tk.id}/messages`, { body: text, internal: note })).then(
      (r) => {
        if (r) {
          setText("");
          setNote(false);
          track("reply", r.mail);
        }
      },
    );
  }
  function change(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const assignee = String(f.get("assignee") ?? "");
    void act(() =>
      api<{ mail: Mail | null }>(`/tickets/${tk.id}`, undefined, "PATCH", {
        status: f.get("status"),
        priority: f.get("priority"),
        assigneeId: assignee || null,
      }),
    ).then((r) => {
      if (r) track("status", r.mail);
    });
  }
  // Asks the same question as before it merges.
  async function merge(f: FormData) {
    const into = Number(f.get("into"));
    if (
      !(await ask.confirm({
        title: t("tickets.mergeButton"),
        body: t("tickets.mergeConfirm", { number: into }),
        confirmLabel: t("tickets.mergeButton"),
      }))
    )
      return false;
    const r = await api<{ ticket: { id: string } }>(`/tickets/${tk.id}/merge`, { into });
    if (r.ticket.id !== tk.id) window.location.assign(`/tickets/${r.ticket.id}`);
    else await reload();
  }
  const eventText = (e: Ticket["events"][number]) =>
    e.kind === "status"
      ? t("tickets.events.status", { value: t(`tickets.status.${e.value}` as MessageKey) })
      : e.kind === "priority"
        ? t("tickets.events.priority", { value: t(`tickets.priority.${e.value}` as MessageKey) })
        : e.kind === "assigned" && !e.value
          ? t("tickets.events.unassigned")
          : t(`tickets.events.${e.kind}` as MessageKey, { value: e.value ?? "" });

  return (
    <>
      {ask.element}
      <Link href="/tickets" className="text-sm text-slate-600 hover:underline">
        ← {t("tickets.back")}
      </Link>
      <Title title={`${t("tickets.number", { number: tk.number })} ${tk.subject}`} />
      <div className="flex flex-wrap gap-2">
        <TicketBadges ticket={tk} />
      </div>
      <Alert text={error} />
      {mail && (
        <p
          role={mail.mail.status === "failed" ? "alert" : "status"}
          className={`rounded-lg px-3 py-2 text-sm ${mail.mail.status === "failed" ? "bg-amber-50 text-amber-900" : "bg-slate-100 text-slate-700"}`}
        >
          {mail.mail.status === "failed"
            ? t(`tickets.mail.failed.${mail.news}`, { error: errorText(mail.mail.code ?? "job_failed") })
            : mail.mail.status === "done"
              ? t(mail.mail.told ? "tickets.mail.told" : "tickets.mail.nobody")
              : t("tickets.mail.sending")}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-3">
          {ticketMessages(tk, who)}

          {tk.canWrite ? (
            <form onSubmit={answer} className={`${card} grid gap-2 px-4 py-4 text-sm`}>
              <label className="grid gap-1">
                {t("tickets.answer")}
                <textarea
                  className={field}
                  required
                  maxLength={20000}
                  rows={5}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              </label>
              <More text={t("tickets.answerHint")} className="text-xs text-slate-500" />
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={note} onChange={(e) => setNote(e.target.checked)} />
                {t("tickets.asNote")}
              </label>
              <div className="flex flex-wrap gap-2">
                <button className={button} disabled={busy || !text.trim()}>
                  {t("tickets.send")}
                </button>
                <button type="button" className={quiet} onClick={() => canned.show()}>
                  {t("tickets.canned")} ({data.replies.length})
                </button>
              </div>
            </form>
          ) : (
            <p className="text-sm text-slate-500">{t("tickets.readOnly")}</p>
          )}
        </div>

        <aside className="space-y-3">
          {ticketFacts(tk)}

          {tk.canWrite && ticketChangeForm(change, tk, data, busy, merging)}

          {ticketHistory(tk, eventText, who)}
        </aside>
      </div>

      {tk.canWrite && (
        <>
          <Dialog {...canned.props} title={t("tickets.canned")} size="lg">
            {data.replies.length === 0 && <p className="text-slate-500">{t("tickets.noCanned")}</p>}
            <ul className="divide-y divide-slate-100">
              {data.replies.map((r) => (
                <li key={r.id} className="flex flex-wrap items-start gap-2 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{r.title}</p>
                    <p className="line-clamp-2 whitespace-pre-wrap text-xs text-slate-500">{r.body}</p>
                  </div>
                  <button
                    type="button"
                    className={button}
                    onClick={() => {
                      setText((v) => (v ? `${v}\n\n${r.body}` : r.body));
                      canned.close();
                    }}
                  >
                    {t("tickets.useCanned")}
                  </button>
                  <button
                    type="button"
                    className={quiet}
                    disabled={busy}
                    onClick={() => void act(() => api(`/ticket-replies/${r.id}`, undefined, "DELETE"))}
                  >
                    {t("tickets.removeCanned")}
                  </button>
                </li>
              ))}
            </ul>
            <form
              className="flex flex-wrap items-end gap-2 border-t border-slate-200 pt-3"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                void act(() =>
                  api("/ticket-replies", { title: String(new FormData(form).get("title")), body: text }),
                ).then((r) => {
                  if (r) form.reset();
                });
              }}
            >
              <label className="grid flex-1 gap-1">
                {t("tickets.cannedTitle")}
                <input className={field} name="title" required maxLength={120} />
              </label>
              <button className={quiet} disabled={busy || !text.trim()}>
                {t("tickets.addCanned")}
              </button>
            </form>
            <Alert text={error} />
          </Dialog>
          <FormDialog
            {...merging.props}
            title={t("tickets.mergeButton")}
            size="sm"
            submitLabel={t("tickets.mergeButton")}
            onSubmit={merge}
          >
            <label className="grid gap-1">
              {t("tickets.merge")}
              <input className={`${field} w-32`} name="into" type="number" min={1} required />
            </label>
          </FormDialog>
        </>
      )}
    </>
  );
}

function ticketHistory(
  tk: Ticket,
  eventText: (e: Ticket["events"][number]) => string,
  who: (p: Person, operator: string | null, side?: string) => string,
) {
  return (
    <Fold title={t("log.title")} meta={String(tk.events.length)}>
      <ul className="divide-y divide-slate-100">
        {tk.events.map((e, i) => (
          <li key={i} className="flex flex-wrap gap-x-3 py-1.5">
            <span className="text-xs text-slate-400">{when(e.at)}</span>
            <span>{eventText(e)}</span>
            {(e.actor || e.operator) && (
              <span className="text-slate-500">{t("tickets.by", { name: who(e.actor, e.operator) })}</span>
            )}
          </li>
        ))}
      </ul>
    </Fold>
  );
}

function ticketChangeForm(
  change: (e: FormEvent<HTMLFormElement>) => void,
  tk: Ticket,
  data: { ticket: Ticket; assignees: { staffId: string; name: string; email: string }[]; replies: Canned[] },
  busy: boolean,
  merging: ReturnType<typeof useDialog<true>>,
) {
  return (
    <form
      onSubmit={change}
      key={`${tk.status}-${tk.priority}-${tk.assignee?.staffId ?? ""}`}
      className={`${card} space-y-2 px-4 py-3 text-sm`}
    >
      <h2 className={heading}>{t("tickets.change")}</h2>
      <label className="grid gap-1">
        {t("tickets.statusLabel")}
        <select className={`${field} w-full min-w-0`} name="status" defaultValue={tk.status}>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`tickets.status.${s}` as MessageKey)}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1">
        {t("tickets.priorityLabel")}
        <select className={`${field} w-full min-w-0`} name="priority" defaultValue={tk.priority}>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {t(`tickets.priority.${p}` as MessageKey)}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1">
        {t("tickets.assignee")}
        <select className={`${field} w-full min-w-0`} name="assignee" defaultValue={tk.assignee?.staffId ?? ""}>
          <option value="">{t("tickets.nobody")}</option>
          {data.assignees.map((a) => (
            <option key={a.staffId} value={a.staffId}>
              {a.name} · {a.email}
            </option>
          ))}
        </select>
      </label>
      <More text={t("tickets.assigneeHint")} className="text-xs text-slate-500" />
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={busy}>
          {t("tickets.save")}
        </button>
        {!tk.mergedInto && (
          <button type="button" className={quiet} onClick={() => merging.show()}>
            {t("tickets.mergeButton")}…
          </button>
        )}
      </div>
    </form>
  );
}

function ticketFacts(tk: Ticket) {
  return (
    <section className={`${card} px-4 py-3`}>
      <Facts stacked>
        <Fact label={t("tickets.reporter")}>
          {tk.reporter.name} · {tk.reporter.email}
          <ReporterAccount tk={tk} />
        </Fact>
        <Fact label={t("tickets.organisation")}>{tk.organisation?.name ?? t("tickets.noOrganisation")}</Fact>
        <Fact label={t("tickets.assignee")}>
          {tk.assignee ? `${tk.assignee.name} · ${tk.assignee.email}` : t("tickets.nobody")}
        </Fact>
        {tk.context.page && (
          <Fact label={t("tickets.page")}>
            <span className="break-all font-mono text-xs">{tk.context.page}</span>
          </Fact>
        )}
        {(tk.sla.respondBy || tk.sla.resolveBy) && (
          <Fact label="SLA">
            {[
              tk.sla.respondBy && t("tickets.respondBy", { at: when(tk.sla.respondBy) }),
              tk.sla.resolveBy && t("tickets.resolveBy", { at: when(tk.sla.resolveBy) }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </Fact>
        )}
        {tk.rating !== null && <Fact label={t("tickets.rating", { stars: tk.rating })}>{tk.ratingComment ?? ""}</Fact>}
        {tk.mergedInto && (
          <Fact label={t("tickets.mergedInto", { number: tk.mergedInto.number })}>
            <Link className="underline" href={`/tickets/${tk.mergedInto.id}`}>
              {t("tickets.number", { number: tk.mergedInto.number })}
            </Link>
          </Fact>
        )}
      </Facts>
    </section>
  );
}

function ticketMessages(tk: Ticket, who: (p: Person, operator: string | null, side?: string) => string) {
  return (
    <ul className="space-y-2">
      {tk.messages.map((m) => (
        <li
          key={m.id}
          className={`rounded-xl px-4 py-3 text-sm ${m.internal ? "border border-amber-200 bg-amber-50" : m.side === "reporter" ? "border border-slate-200 bg-white" : "bg-slate-100"}`}
        >
          <p className="text-xs text-slate-500">
            {m.internal ? t("tickets.note") : t(`tickets.sides.${m.side}` as MessageKey)} ·{" "}
            <span className="font-semibold text-slate-700">{who(m.author, m.operator, m.side)}</span> ·{" "}
            {when(m.createdAt)}
          </p>
          <p className="whitespace-pre-wrap">{m.body}</p>
          <MessageFiles ticketId={tk.id} files={m.files} />
        </li>
      ))}
    </ul>
  );
}

/** A message's attachments: each opens through a link the console signs (ADR 0004). */
function MessageFiles({
  ticketId,
  files,
}: {
  ticketId: string;
  files: { id: string; filename: string; sizeBytes: number }[];
}) {
  if (files.length === 0) return null;
  const open = (fileId: string) =>
    void api<{ url: string }>(`/tickets/${ticketId}/files/${fileId}`).then(
      (r) => window.open(r.url, "_blank", "noopener"),
      () => undefined,
    );
  return (
    <div className="pt-1 text-xs text-slate-500">
      {t("tickets.files")}:{" "}
      {files.map((f, i) => (
        <span key={f.id}>
          {i > 0 && ", "}
          <button type="button" className="underline" onClick={() => open(f.id)}>
            {decodeURIComponent(f.filename)}
          </button>{" "}
          ({bytes(f.sizeBytes)})
        </span>
      ))}
    </div>
  );
}

/**
 * The reporter's account on People, with this ticket as the purpose (ADR 0022): support acts on a
 * platform account from its own ticket; a data protection notice opens as a data request.
 */
function ReporterAccount({
  tk,
}: {
  tk: { number: number | string; category: string; reporter: { accountId: string | null } };
}) {
  if (!tk.reporter.accountId) return null;
  const privacy = tk.category === "privacy";
  return (
    <>
      {" · "}
      <Link
        className="underline"
        href={`/people?account=${tk.reporter.accountId}&ticket=${tk.number}${privacy ? "&purpose=data_request" : ""}`}
      >
        {t(privacy ? "tickets.openRights" : "tickets.openAccount")}
      </Link>
    </>
  );
}
