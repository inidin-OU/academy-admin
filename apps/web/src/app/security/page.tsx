"use client";

// The security page: the security watch's findings, open and closed, each with the way to its update or a security build.

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Fold } from "@/components/fold";
import { Count, More } from "@/components/parts";
import { Alert, button, card, field, heading, quiet, Shell, Title, useData, useMay, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import { FindingBuild, useFindingBuilds } from "./finding-build";

/*
 * The security watch (ADR 0013): what the daily check of the installed packages against the known advisories
 * found, open and resolved, who gets the mails, and "Check now".
 */

type Severity = "critical" | "high" | "medium" | "low" | "unknown";
interface Finding {
  id: string;
  scope: "server" | "lab";
  place: string;
  ecosystem: string;
  package: string;
  version: string;
  advisory: string;
  aliases: string[];
  severity: Severity;
  summary: string | null;
  fixed: string[];
  firstSeenAt: string;
  resolvedAt: string | null;
  mailedAt: string | null;
}
interface Watch {
  recipients: string[];
  admins: string[];
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  counts: { packages: number; advisories: number; open: number; new: number; mailed: number } | null;
  automatic: boolean;
}
interface View {
  watch: Watch;
  findings: Finding[];
}

const load = () => api<View>("/security");
const TONE: Record<Severity, string> = {
  critical: "bg-red-100 text-red-800",
  high: "bg-orange-100 text-orange-800",
  medium: "bg-amber-100 text-amber-800",
  low: "bg-slate-100 text-slate-700",
  unknown: "bg-slate-100 text-slate-500",
};
/** An advisory's page at OSV; Node's releases at nodejs.org. */
const link = (f: Finding) =>
  f.ecosystem === "node"
    ? "https://nodejs.org/en/blog/vulnerability"
    : `https://osv.dev/vulnerability/${encodeURIComponent(f.advisory)}`;

export default function SecurityPage() {
  return (
    <Shell>
      <SecurityBody />
    </Shell>
  );
}

function SecurityBody() {
  const { data, error, busy, act } = useData(load);
  const write = useMay("security");
  const builds = useFindingBuilds();
  if (!data)
    return (
      <>
        <Title title={t("security.title")} />
        <Alert text={error} />
      </>
    );
  const open = data.findings.filter((f) => !f.resolvedAt);
  const resolved = data.findings.filter((f) => f.resolvedAt);
  return (
    <>
      <Title title={t("security.title")} intro={t("security.intro")} />
      <Alert text={error} />
      <State watch={data.watch} busy={busy} write={write} run={() => act(() => api("/security/run", {}))} />
      <section>
        <h2 className={heading}>
          {t("security.open")}{" "}
          <Count n={open.length} warn={open.some((f) => f.severity === "critical" || f.severity === "high")} />
        </h2>
        {open.length === 0 ? (
          <p className="text-sm text-slate-500">{t("security.noneOpen")}</p>
        ) : (
          <Findings list={open} builds={builds} />
        )}
      </section>
      {resolved.length > 0 && (
        <section>
          <Fold title={t("security.resolved")} meta={String(resolved.length)} card>
            <Findings list={resolved} />
          </Fold>
        </section>
      )}
      <Recipients
        watch={data.watch}
        busy={busy}
        write={write}
        save={(recipients) => act(() => api("/security/settings", undefined, "PUT", { recipients }))}
      />
    </>
  );
}

function State({ watch, busy, write, run }: { watch: Watch; busy: boolean; write: boolean; run: () => void }) {
  const c = watch.counts;
  return (
    <section className={`${card} space-y-2 px-4 py-3 text-sm`}>
      <p>
        {watch.finishedAt ? t("security.lastRun", { at: when(watch.finishedAt) }) : t("security.neverRan")}
        {c && ` · ${t("security.counts", { packages: c.packages, advisories: c.advisories, open: c.open })}`}
      </p>
      {watch.error && <p className="text-red-700">{t("security.runError", { error: watch.error })}</p>}
      <p className="text-slate-500">{t(watch.automatic ? "security.daily" : "security.notDaily")}</p>
      <button type="button" className={button} disabled={!write || busy} onClick={run}>
        {t("security.checkNow")}
      </button>
    </section>
  );
}

/** The findings; an open one of a platform lab image also offers its security state (ADR 0028). */
function Findings({ list, builds }: { list: Finding[]; builds?: ReturnType<typeof useFindingBuilds> }) {
  return (
    <ul className="space-y-2">
      {list.map((f) => (
        <li key={f.id}>
          <Fold
            card
            title={
              <span className="flex flex-wrap items-center gap-2">
                <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${TONE[f.severity]}`}>
                  {t(`security.severities.${f.severity}` as MessageKey)}
                </span>
                <span className="font-mono text-sm">
                  {f.package} {f.version}
                </span>
                <span className="text-slate-500">{f.place}</span>
              </span>
            }
            meta={f.advisory}
          >
            <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-slate-500">{t("security.advisory")}</dt>
              <dd>
                <a className="underline" href={link(f)} target="_blank" rel="noreferrer">
                  {f.advisory}
                </a>
                {f.aliases.length > 0 && <span className="text-slate-500"> · {f.aliases.join(", ")}</span>}
              </dd>
              {f.summary && (
                <>
                  <dt className="text-slate-500">{t("security.summary")}</dt>
                  <dd>{f.summary}</dd>
                </>
              )}
              <dt className="text-slate-500">{t("security.fixedIn")}</dt>
              <dd>{f.fixed.length ? f.fixed.join(", ") : t("security.noFix")}</dd>
              <dt className="text-slate-500">{t("security.ecosystem")}</dt>
              <dd>{f.ecosystem}</dd>
              <dt className="text-slate-500">{t("security.firstSeen")}</dt>
              <dd>
                {when(f.firstSeenAt)}
                {f.mailedAt && ` · ${t("security.mailed", { at: when(f.mailedAt) })}`}
                {f.resolvedAt && ` · ${t("security.resolvedAt", { at: when(f.resolvedAt) })}`}
              </dd>
              <FixLink finding={f} />
              {builds && f.scope === "lab" && <FindingBuild finding={f} builds={builds} />}
            </dl>
          </Fold>
        </li>
      ))}
    </ul>
  );
}

function Recipients({
  watch,
  busy,
  write,
  save,
}: {
  watch: Watch;
  busy: boolean;
  write: boolean;
  save: (recipients: string[]) => void;
}) {
  const [text, setText] = useState(watch.recipients.join("\n"));
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    save(text.split(/[\s,;]+/).filter(Boolean));
  };
  return (
    <section>
      <Fold
        title={t("security.recipients")}
        meta={watch.recipients.length ? watch.recipients.join(", ") : t("security.allAdmins")}
        card
      >
        <form className="space-y-2 text-sm" onSubmit={submit}>
          <More
            text={t("security.recipientsHint", { admins: watch.admins.join(", ") || "—" })}
            className="text-slate-500"
          />
          <textarea
            className={`${field} block w-full max-w-lg font-mono`}
            rows={4}
            aria-label={t("security.recipients")}
            value={text}
            disabled={!write || busy}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className={quiet} disabled={!write || busy}>
            {t("security.save")}
          </button>
        </form>
      </Fold>
    </section>
  );
}

/** A server system's place reads "host (address) · system" (the API's systemPlace). */
const SYSTEM_PLACE = /\((\d{1,3}(?:\.\d{1,3}){3})\) · system$/;

/**
 * "Fix" on a finding in a server's own system (ADR 0029): Server → Updates with that server opened and the
 * updates of the finding's source package picked, for a preview there.
 */
function FixLink({ finding: f }: { finding: Finding }) {
  const address = f.scope === "server" && !f.resolvedAt ? SYSTEM_PLACE.exec(f.place)?.[1] : undefined;
  if (!address) return null;
  return (
    <>
      <dt className="text-slate-500">{t("serverUpdates.title")}</dt>
      <dd>
        <Link
          className="text-brand-600 underline"
          href={`/server#updates/upd-${address}/fix-${encodeURIComponent(f.package)}`}
        >
          {t("serverUpdates.fix")}
        </Link>
      </dd>
    </>
  );
}
