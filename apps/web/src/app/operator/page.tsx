"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useConfirm } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { More, SideNav } from "@/components/parts";
import { Alert, button, card, field, quiet, Shell, Title, useMay, useData } from "@/components/shell";
import { useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

interface SubProcessor {
  name: string;
  service: string;
  location: string;
  when: string;
}
interface Recipient {
  name: string;
  reason: string;
}
interface Operator {
  operationMode: "saas" | "single";
  productName: string;
  description: string | null;
  companyName: string | null;
  address: string | null;
  registrationNumber: string | null;
  vatNumber: string | null;
  representative: string | null;
  email: string | null;
  phone: string | null;
  dsaContactEmail: string | null;
  contactEmail: string | null;
  securityContact: string | null;
  privacyContact: string | null;
  dpo: string | null;
  governingLaw: string | null;
  courts: string | null;
  websiteUrl: string | null;
  websiteLabel: string | null;
  botInfoUrl: string | null;
  sourceCodeUrl: string | null;
  logoAlt: string | null;
  dpaSubProcessors: SubProcessor[] | null;
  dpaOtherRecipients: Recipient[] | null;
  dpaMeasures: Record<string, string> | null;
  dpaRevision: string | null;
  /** What the current revision changes, quoted in the notice to organisations. */
  dpaRevisionNote: string | null;
}
interface View {
  operator: Operator;
  logo: { type: string; width: number; height: number; updatedAt: string | null } | null;
  openPoints: string[];
  requiredMeasures: string[];
  /** Active sub-processors in the provider register (Operations → Providers). */
  registerSubProcessors?: number;
}

const load = () => api<View>("/operator");

/** The fields of a section, each a text input (area: a text area) named after the column's key. */
const SECTIONS: { key: string; fields: { key: keyof Operator; area?: boolean; type?: string }[] }[] = [
  {
    key: "brand",
    fields: [
      { key: "productName" },
      { key: "description", area: true },
      { key: "websiteUrl", type: "url" },
      { key: "websiteLabel" },
    ],
  },
  {
    key: "company",
    fields: [
      { key: "companyName" },
      { key: "address", area: true },
      { key: "registrationNumber" },
      { key: "vatNumber" },
      { key: "representative" },
      { key: "email", type: "email" },
      { key: "phone" },
      { key: "dsaContactEmail", type: "email" },
      { key: "contactEmail", type: "email" },
      { key: "securityContact" },
    ],
  },
  {
    key: "contracts",
    fields: [
      { key: "governingLaw" },
      { key: "courts" },
      { key: "privacyContact" },
      { key: "dpo" },
      { key: "dpaRevision" },
      { key: "dpaRevisionNote", area: true },
    ],
  },
  {
    key: "technical",
    fields: [
      { key: "sourceCodeUrl", type: "url" },
      { key: "botInfoUrl", type: "url" },
    ],
  },
];
const MEASURES = Array.from({ length: 18 }, (_, i) => String(i + 1));

const PARTS = ["mode", "brand", "company", "contracts", "technical", "subProcessors", "measures"] as const;
type Part = (typeof PARTS)[number];

/** The part of the page where an open point is filled in. */
function partOf(point: string): Part | null {
  if (point.startsWith("dpaMeasures")) return "measures";
  if (point === "logoAlt") return "brand";
  if (point === "dpaSubProcessors") return "subProcessors";
  if (point === "operationMode") return "mode";
  const s = SECTIONS.find((x) => x.fields.some((f) => f.key === point));
  return (s?.key as Part | undefined) ?? null;
}

/**
 * Who runs this Academy: brand and logo, the operator's party in the contracts, the DPA's facts. One part
 * at a time from the side list (the address keeps it: /operator#company); a red dot marks a part with
 * open points, and the open points above lead to their part. Each part keeps its own form and Save.
 */
export default function OperatorPage() {
  return (
    <Shell>
      <OperatorBody />
    </Shell>
  );
}

type Ask = ReturnType<typeof useConfirm>;

function OperatorBody() {
  const { data, error, busy, act } = useData(load);
  const write = useMay("operator");
  const [part, setPart] = useTab(PARTS);
  const ask = useConfirm();

  function save(e: FormEvent<HTMLFormElement>, keys: (keyof Operator)[]) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const changes = Object.fromEntries(keys.map((k) => [k, String(f.get(k) ?? "").trim()]));
    void act(() => api("/operator", undefined, "PUT", changes));
  }

  if (!data)
    return (
      <>
        <Title title={t("operator.title")} intro={t("operator.intro")} />
        <Alert text={error} />
      </>
    );
  const o = data.operator;
  const withPoints = new Set(data.openPoints.map(partOf).filter((p): p is Part => !!p));
  const section = SECTIONS.find((s) => s.key === part);
  return (
    <>
      <Title title={t("operator.title")} intro={t("operator.intro")} />
      <Alert text={error} />
      {data.openPoints.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-medium">{t("operator.openPoints")}</p>
          <ul className="mt-1 list-disc pl-5">
            {data.openPoints.map((p) => {
              const label = p.startsWith("dpaMeasures.")
                ? t("operator.measureMissing", { n: p.slice(12) })
                : t(`operator.fields.${p}` as MessageKey);
              const to = partOf(p);
              return (
                <li key={p}>
                  {to ? (
                    <button
                      type="button"
                      className="text-left underline decoration-amber-400 hover:text-amber-950"
                      onClick={() => setPart(to)}
                    >
                      {label}
                    </button>
                  ) : (
                    label
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <SideNav
        items={PARTS.map((k) => ({ key: k, label: t(`operator.nav.${k}` as MessageKey), dot: withPoints.has(k) }))}
        value={part}
        onPick={setPart}
        label={t("operator.nav.label")}
      >
        {part === "mode" && <Mode operator={o} write={write} busy={busy} act={act} ask={ask} />}

        {section && (
          <form
            key={`${section.key}-${JSON.stringify(o)}`}
            onSubmit={(e) =>
              save(
                e,
                section.fields.map((f) => f.key),
              )
            }
            className={`${card} space-y-3 px-4 py-4 text-sm`}
          >
            <h2 className="font-semibold">{t(`operator.sections.${section.key}` as MessageKey)}</h2>
            {section.fields.map((f) => (
              <label key={f.key} className="grid gap-1 sm:grid-cols-[14rem_1fr] sm:items-start">
                <span className="font-medium sm:pt-1.5">{t(`operator.fields.${f.key}` as MessageKey)}</span>
                {f.area ? (
                  <textarea
                    className={field}
                    name={f.key}
                    rows={3}
                    defaultValue={(o[f.key] as string | null) ?? ""}
                    disabled={!write}
                  />
                ) : (
                  <input
                    className={field}
                    name={f.key}
                    type={f.type ?? "text"}
                    defaultValue={(o[f.key] as string | null) ?? ""}
                    disabled={!write}
                  />
                )}
              </label>
            ))}
            {write && (
              <button className={button} disabled={busy}>
                {t("operator.save")}
              </button>
            )}
          </form>
        )}

        {part === "brand" && <LogoCard view={data} write={write} busy={busy} act={act} />}
        {part === "subProcessors" && <SubProcessors operator={o} inRegister={data.registerSubProcessors ?? 0} />}
        {part === "measures" && (
          <Measures operator={o} required={data.requiredMeasures} write={write} busy={busy} act={act} />
        )}
      </SideNav>
      {ask.element}
    </>
  );
}

type Act = (run: () => Promise<unknown>) => Promise<unknown>;

function Mode({
  operator,
  write,
  busy,
  act,
  ask,
}: {
  operator: Operator;
  write: boolean;
  busy: boolean;
  act: Act;
  ask: Ask;
}) {
  async function pick(m: "saas" | "single") {
    if (
      m === "single" &&
      !(await ask.confirm({ title: t("operator.mode.single.label"), body: t("operator.mode.confirmSingle") }))
    )
      return;
    void act(() => api("/operator", undefined, "PUT", { operationMode: m }));
  }
  return (
    <section className={`${card} space-y-2 px-4 py-4 text-sm`}>
      <h2 className="font-semibold">{t("operator.sections.mode")}</h2>
      {(["saas", "single"] as const).map((m) => (
        <label key={m} className="flex items-start gap-2">
          <input
            type="radio"
            name="operationMode"
            className="mt-1"
            checked={operator.operationMode === m}
            disabled={!write || busy}
            onChange={() => void pick(m)}
          />
          <span>
            <span className="font-medium">{t(`operator.mode.${m}.label` as MessageKey)}</span>
            <span className="block text-slate-500">{t(`operator.mode.${m}.hint` as MessageKey)}</span>
          </span>
        </label>
      ))}
    </section>
  );
}

function LogoCard({ view, write, busy, act }: { view: View; write: boolean; busy: boolean; act: Act }) {
  const [problem, setProblem] = useState<string | null>(null);
  const logo = view.logo;

  async function upload(file: File) {
    setProblem(null);
    if (file.size > 1_048_576) {
      setProblem(t("operator.logo.tooLarge"));
      return;
    }
    const url = URL.createObjectURL(file);
    const size = await new Promise<{ width: number; height: number } | null>((done) => {
      const img = new Image();
      img.onload = () => done({ width: Math.round(img.naturalWidth) || 1, height: Math.round(img.naturalHeight) || 1 });
      img.onerror = () => done(null);
      img.src = url;
    });
    URL.revokeObjectURL(url);
    if (!size) {
      setProblem(t("operator.logo.unreadable"));
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const scale = Math.min(1, 4000 / Math.max(size.width, size.height));
    await act(() =>
      api("/operator/logo", undefined, "PUT", {
        type: file.type,
        data: btoa(binary),
        width: Math.max(1, Math.round(size.width * scale)),
        height: Math.max(1, Math.round(size.height * scale)),
      }),
    );
  }

  return (
    <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
      <h2 className="font-semibold">{t("operator.sections.logo")}</h2>
      <More text={t("operator.logo.hint")} />
      {logo ? (
        <div className="flex flex-wrap items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/api/operator/logo?v=${encodeURIComponent(logo.updatedAt ?? "")}`}
            alt={view.operator.logoAlt ?? view.operator.productName}
            className="max-h-20 max-w-xs rounded border border-slate-200 bg-white p-2"
          />
          <span className="text-slate-500">
            {logo.type}, {logo.width} × {logo.height}
          </span>
        </div>
      ) : (
        <p className="text-slate-500">{t("operator.logo.none")}</p>
      )}
      <form
        key={view.operator.logoAlt ?? ""}
        onSubmit={(e) => {
          e.preventDefault();
          void act(() =>
            api("/operator", undefined, "PUT", { logoAlt: String(new FormData(e.currentTarget).get("logoAlt") ?? "") }),
          );
        }}
        className="grid gap-1 sm:grid-cols-[14rem_1fr_auto] sm:items-center"
      >
        <span className="font-medium">{t("operator.fields.logoAlt")}</span>
        <input className={field} name="logoAlt" defaultValue={view.operator.logoAlt ?? ""} disabled={!write} />
        {write && (
          <button className={quiet} disabled={busy}>
            {t("operator.save")}
          </button>
        )}
      </form>
      {write && (
        <div className="flex flex-wrap items-center gap-2">
          <label className={`${quiet} cursor-pointer`}>
            {t(logo ? "operator.logo.replace" : "operator.logo.upload")}
            <input
              type="file"
              className="hidden"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void upload(f);
              }}
            />
          </label>
          {logo && (
            <button
              type="button"
              className={quiet}
              disabled={busy}
              onClick={() => void act(() => api("/operator/logo", undefined, "DELETE"))}
            >
              {t("operator.logo.remove")}
            </button>
          )}
        </div>
      )}
      <Alert text={problem} />
    </section>
  );
}

/** Annex 3's sub-processors live in the provider register now; the old list (platform_operator.dpa_sub_processors) stays as it is. */
function SubProcessors({ operator, inRegister }: { operator: Operator; inRegister: number }) {
  const old = operator.dpaSubProcessors?.length ?? 0;
  return (
    <section className={`${card} space-y-2 px-4 py-4 text-sm`}>
      <h2 className="font-semibold">{t("operator.sections.subProcessors")}</h2>
      <p className="text-slate-500">{t("operator.subProcessors.hint")}</p>
      <p>
        {inRegister
          ? t("operator.subProcessors.inRegister", { n: inRegister })
          : old
            ? t("operator.subProcessors.oldList", { n: old })
            : t("operator.subProcessors.none")}{" "}
        <Link href="/providers" className="font-medium text-brand-600 underline">
          {t("operator.subProcessors.open")}
        </Link>
      </p>
    </section>
  );
}

/**
 * Annex 2's measures: one folded line each (its first words, or "missing" for a required one still
 * empty); one Save for all. A closed fold's text is saved too.
 */
function Measures({
  operator,
  required,
  write,
  busy,
  act,
}: {
  operator: Operator;
  required: string[];
  write: boolean;
  busy: boolean;
  act: Act;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? MEASURES : required;
  return (
    <form
      key={JSON.stringify(operator.dpaMeasures)}
      className={`${card} space-y-3 px-4 py-4 text-sm`}
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const measures = { ...operator.dpaMeasures };
        for (const n of shown) measures[n] = String(f.get(`m${n}`) ?? "").trim();
        void act(() => api("/operator", undefined, "PUT", { dpaMeasures: measures }));
      }}
    >
      <h2 className="font-semibold">{t("operator.sections.measures")}</h2>
      <More text={t("operator.measures.hint")} />
      <div className="space-y-2">
        {shown.map((n) => {
          const text = operator.dpaMeasures?.[n]?.trim() ?? "";
          const need = required.includes(n);
          const words = text.split(/\s+/).filter(Boolean);
          const meta = text
            ? `${words.slice(0, 10).join(" ")}${words.length > 10 ? " …" : ""}`
            : need
              ? t("operator.measures.missing")
              : t("operator.measures.portalText");
          const name = t(`operator.measures.n${n}` as MessageKey);
          return (
            <Fold
              key={n}
              id={`m${n}`}
              title={`${name}${need ? " *" : ""}`}
              meta={meta}
              tone={need && !text ? "warn" : "default"}
            >
              <textarea
                className={`${field} w-full`}
                name={`m${n}`}
                rows={4}
                aria-label={name}
                defaultValue={operator.dpaMeasures?.[n] ?? ""}
                disabled={!write}
                placeholder={need ? "" : t("operator.measures.portalText")}
              />
            </Fold>
          );
        })}
      </div>
      <div className="flex gap-2">
        <button type="button" className={quiet} onClick={() => setAll((a) => !a)}>
          {t(all ? "operator.measures.fewer" : "operator.measures.all")}
        </button>
        {write && (
          <button className={button} disabled={busy}>
            {t("operator.save")}
          </button>
        )}
      </div>
    </form>
  );
}
