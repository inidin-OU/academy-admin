"use client";

import { useCallback, useState } from "react";
import {
  noPurpose,
  PurposeBar,
  purposeBody,
  purposeHeaders,
  purposeReady,
  type AccessPurpose,
} from "@/components/access-purpose";
import { CopyLine } from "@/components/copy-line";
import { FormDialog, useDialog } from "@/components/dialog";
import { Count, Rows, Steps, SummaryRow } from "@/components/parts";
import { Alert, button, card, field, heading, quiet, Shell, Title, useData, when } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api, read } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { fromInput, toInput } from "@/lib/dates";
import { ZonedInput } from "@/components/zone-hint";

type Kind = "content" | "information" | "art18";
type Status = "open" | "done" | "refused";
interface Order {
  id: string;
  kind: Kind;
  receivedAt: string;
  authority: string;
  memberState: string;
  legalBasis: string;
  reference: string;
  items: string;
  deadlineAt: string | null;
  status: Status;
  actionTaken: string;
  actionAt: string | null;
  answer: string;
  answeredAt: string | null;
  personInformedAt: string | null;
  personNotInformedReason: string;
  personInformAfter: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string | null;
  openSteps: string[];
}
const KINDS: Kind[] = ["content", "information", "art18"];
const STATUSES: Status[] = ["open", "done", "refused"];
const TEXTS = [
  "authority",
  "legalBasis",
  "reference",
  "items",
  "actionTaken",
  "answer",
  "personNotInformedReason",
  "notes",
] as const;
const DATES = ["receivedAt", "deadlineAt", "actionAt", "answeredAt", "personInformedAt", "personInformAfter"] as const;
type Text = (typeof TEXTS)[number];
type DateKey = (typeof DATES)[number];
const LONG = new Set<string>(["items", "actionTaken", "answer", "notes"]);
/** The form's fields in groups, so the seventeen of them read as four parts. Notes come last, on their own. */
const GROUPS: {
  key: "order" | "dates" | "action" | "person";
  fields: (Text | DateKey | "kind" | "status" | "memberState")[];
}[] = [
  { key: "order", fields: ["kind", "status", "memberState", "authority", "legalBasis", "reference", "items"] },
  { key: "dates", fields: ["receivedAt", "deadlineAt"] },
  { key: "action", fields: ["actionTaken", "actionAt", "answer", "answeredAt"] },
  { key: "person", fields: ["personInformedAt", "personNotInformedReason", "personInformAfter"] },
];
const TABS = ["orders", "handle", "art18"] as const;

/** An ISO time as a datetime-local value in the viewer's zone, and back (lib/dates.ts). */
const local = (iso: string | null) => toInput(iso);
const iso = (v: string) => fromInput(v);

/**
 * Orders from authorities under the DSA (the portal's ADR 0331): orders to act against illegal content
 * (Art. 9), to provide information (Art. 10), and the team's own notifications under Art. 18. Platform
 * administrators only; every look and change says why and goes into the log. In tabs: the register,
 * how to handle an order, and the Art. 18 checklist.
 */
export default function AuthorityOrdersPage() {
  return (
    <Shell>
      <OrdersBody />
    </Shell>
  );
}

function OrdersBody() {
  const [access, setAccess] = useState<AccessPurpose>(noPurpose);
  const [asked, setAsked] = useState<AccessPurpose | null>(null);
  const load = useCallback(
    () => (asked ? read<{ orders: Order[] }>("/dsa/orders", purposeHeaders(asked)) : Promise.resolve(null)),
    [asked],
  );
  const { data, error, busy, reload } = useData(load);
  const editor = useDialog<Order | "new">();
  const [tab, setTab] = useTab(TABS);
  const ready = purposeReady(access);
  const open = data ? data.orders.filter((o) => o.status === "open").length : null;

  return (
    <>
      <Title title={t("dsaOrders.title")} intro={t("dsaOrders.intro")} />
      <PurposeBar value={access} onChange={setAccess} />
      <Alert text={error} />
      <Tabs
        tabs={TABS}
        value={tab}
        onPick={setTab}
        label={(k) => t(`dsaOrders.tabs.${k}`)}
        badge={(k) => (k === "orders" ? <Count n={open} warn /> : null)}
      />

      {tab === "orders" && (
        <Panel id="orders">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={!ready} onClick={() => setAsked(access)}>
              {t("dsaOrders.show")}
            </button>
            <button type="button" className={quiet} disabled={!ready || busy} onClick={() => editor.show("new")}>
              + {t("dsaOrders.add")}
            </button>
          </div>
          {data && (
            <Rows empty={t("dsaOrders.none")}>
              {data.orders.map((o) => (
                <SummaryRow
                  key={o.id}
                  title={t(`dsaOrders.kinds.${o.kind}` as MessageKey)}
                  onOpen={ready ? () => editor.show(o) : undefined}
                  badges={
                    <span
                      className={`rounded-full px-2 text-xs font-medium ${o.status === "open" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600"}`}
                    >
                      {t(`dsaOrders.statuses.${o.status}` as MessageKey)}
                    </span>
                  }
                  meta={
                    <>
                      {t("dsaOrders.columns.received")} {when(o.receivedAt)}
                      {o.deadlineAt && <> · {t("dsaOrders.deadline", { date: when(o.deadlineAt) })}</>}
                      {" · "}
                      {o.authority} ({o.memberState}){o.reference && <> · {o.reference}</>}
                      <span className="block">
                        {t("dsaOrders.columns.open")}:{" "}
                        {o.openSteps.length
                          ? o.openSteps.map((s) => t(`dsaOrders.steps.${s}` as MessageKey)).join(" · ")
                          : "—"}
                      </span>
                    </>
                  }
                  aside={
                    <button type="button" className={quiet} disabled={!ready} onClick={() => editor.show(o)}>
                      {t("dsaOrders.edit")}
                    </button>
                  }
                />
              ))}
            </Rows>
          )}
        </Panel>
      )}

      {tab === "handle" && (
        <Panel id="handle">
          <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
            <h2 className={heading}>{t("dsaOrders.procedure.title")}</h2>
            <Steps
              items={(["record", "check", "act", "answer", "person"] as const).map((k) => ({
                title: t(`dsaOrders.procedure.${k}` as MessageKey),
              }))}
            />
          </section>
        </Panel>
      )}

      {tab === "art18" && (
        <Panel id="art18">
          <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
            <h2 className={heading}>{t("dsaOrders.art18.title")}</h2>
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
              {t("dsaOrders.art18.when")}
            </p>
            <Steps
              items={(["inform", "estonia", "give", "keep", "record", "act"] as const).map((k) => ({
                title: t(`dsaOrders.art18.${k}` as MessageKey),
              }))}
            />
            <p className="font-medium">{t("dsaOrders.art18.template")}</p>
            <CopyLine value={t("dsaOrders.art18.templateText")} />
          </section>
        </Panel>
      )}

      <FormDialog
        {...editor.props}
        size="lg"
        title={editor.value && editor.value !== "new" ? t("dsaOrders.edit") : t("dsaOrders.add")}
        submitLabel={t("dsaOrders.save")}
        disabled={!ready}
        onSubmit={async (f) => {
          const id = editor.value && editor.value !== "new" ? editor.value.id : null;
          const text = (k: string) => String(f.get(k) ?? "");
          const body: Record<string, unknown> = {
            ...purposeBody(access),
            kind: text("kind"),
            status: text("status"),
            memberState: text("memberState").toUpperCase(),
          };
          for (const k of TEXTS) body[k] = text(k);
          for (const k of DATES) body[k] = iso(text(k));
          await (id ? api(`/dsa/orders/${id}`, undefined, "PUT", body) : api("/dsa/orders", body));
          await reload();
        }}
      >
        {editor.value && <OrderFields order={editor.value === "new" ? null : editor.value} />}
      </FormDialog>
    </>
  );
}

/** The order's fields, filled from the saved order (or a new one's defaults: received now, EE). */
function OrderFields({ order }: { order: Order | null }) {
  const value = (k: Text | DateKey | "kind" | "status" | "memberState"): string => {
    if (!order)
      return k === "kind"
        ? "content"
        : k === "status"
          ? "open"
          : k === "memberState"
            ? "EE"
            : k === "receivedAt"
              ? toInput(new Date())
              : "";
    if ((DATES as readonly string[]).includes(k)) return local(order[k as DateKey]);
    return order[k as Text | "kind" | "status" | "memberState"];
  };
  const input = (k: Text | DateKey | "kind" | "status" | "memberState") => {
    if (k === "kind" || k === "status") {
      const options = k === "kind" ? KINDS : STATUSES;
      return (
        <label key={k} className="grid gap-1">
          {t(`dsaOrders.fields.${k}`)}
          <select className={field} name={k} defaultValue={value(k)}>
            {options.map((o) => (
              <option key={o} value={o}>
                {t(`dsaOrders.${k === "kind" ? "kinds" : "statuses"}.${o}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
      );
    }
    if (k === "memberState") {
      return (
        <label key={k} className="grid gap-1">
          {t("dsaOrders.fields.memberState")}
          <input
            className={field}
            name={k}
            defaultValue={value(k)}
            maxLength={2}
            required
            onInput={(e) => {
              e.currentTarget.value = e.currentTarget.value.toUpperCase();
            }}
          />
        </label>
      );
    }
    if ((DATES as readonly string[]).includes(k)) {
      return (
        <label key={k} className="grid gap-1">
          {t(`dsaOrders.fields.${k}` as MessageKey)}
          <ZonedInput name={k} defaultValue={value(k)} required={k === "receivedAt"} />
        </label>
      );
    }
    return (
      <label key={k} className={`grid gap-1 ${LONG.has(k) ? "sm:col-span-2" : ""}`}>
        {t(`dsaOrders.fields.${k}` as MessageKey)}
        {LONG.has(k) ? (
          <textarea className={field} name={k} rows={3} defaultValue={value(k)} maxLength={4000} />
        ) : (
          <input
            className={field}
            name={k}
            defaultValue={value(k)}
            maxLength={k === "personNotInformedReason" ? 1000 : 300}
            required={k === "authority"}
          />
        )}
      </label>
    );
  };
  return (
    <>
      {GROUPS.map((g) => (
        <fieldset key={g.key} className="grid gap-3 rounded-xl border border-slate-200 px-3 pt-1 pb-3 sm:grid-cols-2">
          <legend className="px-1 text-sm font-semibold text-slate-900">{t(`dsaOrders.groups.${g.key}`)}</legend>
          {g.fields.map(input)}
        </fieldset>
      ))}
      <div className="grid">{input("notes")}</div>
    </>
  );
}
