"use client";

import { useCallback, useState } from "react";
import { FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { Alert, button, card, danger, field, Shell, Title, useMay, useData, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

type Show = "open" | "answered" | "all";
type Plan = "free" | "pro" | "business" | "enterprise";
const PLANS: Plan[] = ["free", "pro", "business", "enterprise"];
interface Application {
  id: string;
  name: string;
  email: string;
  organisation: string;
  message: string;
  fromAssistant: boolean;
  conversation: string | null;
  createdAt: string;
  dueAt: string;
  overdue: boolean;
  confirmed: boolean;
  answer: "invited" | "declined" | null;
  answeredAt: string | null;
  answerSent: boolean;
}
interface View {
  available: boolean;
  answerWithinHours: number;
  counts: { open: number; overdue: number; answered: number };
  applications: Application[];
}
const planName = (p: Plan) => t(`organisations.plans.${p}` as MessageKey);

/**
 * Settings → Beta applications: what people sent through the website's beta form, oldest first, with
 * the time the website promised an answer by (24 hours). Operations answers each one, once: a beta
 * code (made in the portal like on Beta codes, its note the application's number) or a decline. The
 * website mails the answer itself, within a few minutes; this page shows when it has.
 */
export default function BetaApplicationsPage() {
  return (
    <Shell>
      <Body />
    </Shell>
  );
}

function Body() {
  const [show, setShow] = useState<Show>("open");
  const load = useCallback(() => api<View>(`/beta-applications?show=${show}`), [show]);
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("betaApplications");
  const invite = useDialog<Application>();
  const ask = useConfirm();

  async function decline(a: Application) {
    if (
      await ask.confirm({
        title: t("betaApplications.decline"),
        body: t("betaApplications.declineConfirm", { email: a.email }),
        danger: true,
        confirmLabel: t("betaApplications.decline"),
      })
    ) {
      void act(() => api(`/beta-applications/${a.id}/decline`, {}));
    }
  }

  return (
    <>
      <Title title={t("betaApplications.title")} intro={t("betaApplications.intro")} />
      <Alert text={error} />
      {data && !data.available && (
        <p
          className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800"
          data-testid="beta-applications-unavailable"
        >
          {t("betaApplications.unavailable")}
        </p>
      )}
      {!write && data?.available && <p className="text-sm text-slate-500">{t("betaApplications.readOnly")}</p>}

      {data?.available && (
        <section className={`${card} px-4 py-3`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1" role="tablist">
              {(["open", "answered", "all"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={show === s}
                  onClick={() => setShow(s)}
                  className={`rounded-lg px-3 py-1 text-sm font-medium ${show === s ? "bg-brand-600 text-white" : "text-brand-600 hover:bg-slate-50"}`}
                >
                  {t(`betaApplications.show.${s}` as MessageKey)}
                </button>
              ))}
            </div>
            <span
              className={`text-sm ${data.counts.overdue > 0 ? "font-medium text-red-700" : "text-slate-500"}`}
              data-testid="beta-applications-counts"
            >
              {t("betaApplications.counts", {
                open: String(data.counts.open),
                overdue: String(data.counts.overdue),
                answered: String(data.counts.answered),
              })}
            </span>
          </div>
          {data.applications.length === 0 ? (
            <p className="text-sm text-slate-500">{t("betaApplications.none")}</p>
          ) : (
            <ul className="space-y-2" data-testid="beta-applications">
              {data.applications.map((a) => (
                <li key={a.id}>
                  <Fold
                    id={`application-${a.id}`}
                    card
                    title={`${a.name} · ${a.email}`}
                    meta={[
                      a.organisation || null,
                      `${t("betaApplications.received")} ${when(a.createdAt)}`,
                      a.answer
                        ? t(`betaApplications.answer.${a.answer}` as MessageKey)
                        : a.overdue
                          ? t("betaApplications.overdue")
                          : t("betaApplications.due", { time: when(a.dueAt) }),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  >
                    <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
                      <dt className="font-medium">{t("betaApplications.organisation")}</dt>
                      <dd>{a.organisation || "—"}</dd>
                      <dt className="font-medium">{t("betaApplications.message")}</dt>
                      <dd className="whitespace-pre-wrap">{a.message || t("betaApplications.noMessage")}</dd>
                    </dl>
                    {a.fromAssistant && <p className="text-sm text-slate-500">{t("betaApplications.fromAssistant")}</p>}
                    {a.conversation && (
                      <details className="text-sm">
                        <summary className="cursor-pointer font-medium">{t("betaApplications.conversation")}</summary>
                        <p className="mt-1 whitespace-pre-wrap text-slate-600">{a.conversation}</p>
                      </details>
                    )}
                    {!a.confirmed && <p className="text-sm text-amber-700">{t("betaApplications.notConfirmed")}</p>}
                    {a.answer ? (
                      <p className="text-sm" data-testid="beta-application-answer">
                        <span className="font-medium">{t(`betaApplications.answer.${a.answer}` as MessageKey)}</span>{" "}
                        <span className="text-slate-500">
                          {a.answeredAt && t("betaApplications.answered", { time: when(a.answeredAt) })} ·{" "}
                          {t(a.answerSent ? "betaApplications.sent" : "betaApplications.sending")}
                        </span>
                      </p>
                    ) : (
                      write && (
                        <div className="flex flex-wrap gap-2">
                          <button type="button" className={button} disabled={busy} onClick={() => invite.show(a)}>
                            {t("betaApplications.invite")}
                          </button>
                          <button type="button" className={danger} disabled={busy} onClick={() => void decline(a)}>
                            {t("betaApplications.decline")}
                          </button>
                        </div>
                      )
                    )}
                  </Fold>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {write && invite.value && (
        <FormDialog
          {...invite.props}
          title={`${t("betaApplications.invite")}: ${invite.value.email}`}
          submitLabel={t("betaApplications.invite")}
          onSubmit={async (f) => {
            const a = invite.value!;
            const r = await api<{ code: string }>(`/beta-applications/${a.id}/invite`, {
              plan: String(f.get("plan")),
              planUntil: String(f.get("planUntil") ?? ""),
            });
            await reload();
            return (
              <p className="text-sm text-teal-700" data-testid="beta-application-invited">
                {t("betaApplications.invited", { code: r.code, email: a.email })}
              </p>
            );
          }}
        >
          <p className="text-sm text-slate-500">{t("betaApplications.inviteIntro")}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t("betaApplications.plan")}</span>
              <select className={field} name="plan" defaultValue="enterprise">
                {PLANS.map((p) => (
                  <option key={p} value={p}>
                    {planName(p)}
                  </option>
                ))}
              </select>
              <span className="text-slate-500">{t("betaApplications.planHint")}</span>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t("betaApplications.planUntil")}</span>
              <input className={field} type="date" name="planUntil" />
              <span className="text-slate-500">{t("betaApplications.planUntilHint")}</span>
            </label>
          </div>
        </FormDialog>
      )}
      {ask.element}
    </>
  );
}
