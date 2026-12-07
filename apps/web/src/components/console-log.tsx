"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { card, field, quiet, useMe, when } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { errorText, t, type MessageKey } from "@/lib/i18n";
import { logQuery, type LogKind, type LogLine } from "@/lib/logs";

interface Member {
  id: string;
  name: string;
  email: string;
}

/**
 * A log line's detail: one cut-off line, and a click on it shows the whole of it, formatted
 * (before, only on hover). Nothing when it has none.
 */
export function LogDetail({ detail }: { detail: Record<string, unknown> }) {
  const [open, setOpen] = useState(false);
  if (Object.keys(detail).length === 0) return null;
  const line = JSON.stringify(detail);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title={open ? t("logs.lessDetail") : `${t("logs.moreDetail")}: ${line}`}
        className="block w-full truncate rounded text-left font-mono text-xs text-slate-400 hover:text-slate-600"
      >
        {line}
      </button>
      {open && (
        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-slate-50 px-2 py-1.5 font-mono text-xs text-slate-600">
          {JSON.stringify(detail, null, 2)}
        </pre>
      )}
    </div>
  );
}

const KIND_TONES: Record<string, string> = {
  changes: "bg-slate-100 text-slate-700",
  "sign-ins": "bg-sky-50 text-sky-800",
  access: "bg-amber-50 text-amber-900",
  team: "bg-orange-50 text-orange-800",
  mcp: "bg-violet-50 text-violet-800",
};

/**
 * The console's own log (the API's /api/logs/console), a page at a time: one kind, or all of them;
 * for one team member (their page), or with a filter by person and by words (the Logs area's pages).
 * It only reads.
 */
export function ConsoleLog({ kind, person }: { kind: LogKind; person?: { id: string; name: string } }) {
  const { staff } = useMe();
  const [lines, setLines] = useState<LogLine[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState(person?.id ?? "");
  const [words, setWords] = useState("");
  // The words searched for: taken from the field when the form is sent, not at every key.
  const [q, setQ] = useState("");
  const [team, setTeam] = useState<Member[]>([]);

  const load = useCallback(
    async (before?: string) => {
      setBusy(true);
      setError(null);
      try {
        const r = await api<{ entries: LogLine[]; next: string | null }>(
          `/logs/console${logQuery({ kind, person: who, q, before })}`,
        );
        setLines((old) => (before ? [...(old ?? []), ...r.entries] : r.entries));
        setNext(r.next);
      } catch (err) {
        setError(errorText(err instanceof ApiError ? err.code : "error"));
      } finally {
        setBusy(false);
      }
    },
    [kind, who, q],
  );

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (person) return;
    void api<{ team: Member[] }>("/team").then(
      (r) => setTeam(r.team),
      () => setTeam([]),
    );
  }, [person]);

  function search(e: FormEvent) {
    e.preventDefault();
    if (words.trim() === q) void load();
    else setQ(words.trim());
  }

  return (
    <section className="space-y-3">
      <form onSubmit={search} className="flex flex-wrap items-center gap-2">
        {!person && (
          <select
            className={`${field} w-full min-w-0 sm:w-auto sm:max-w-xs`}
            value={who}
            onChange={(e) => setWho(e.target.value)}
            aria-label={t("team.person")}
          >
            <option value="">{t("logs.everyone")}</option>
            {team.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.email})
              </option>
            ))}
          </select>
        )}
        <input
          className={`${field} w-full min-w-0 flex-1 sm:w-auto sm:min-w-64`}
          value={words}
          onChange={(e) => setWords(e.target.value)}
          placeholder={t("logs.words")}
          maxLength={100}
        />
        <button className={quiet} disabled={busy}>
          {t("logs.search")}
        </button>
      </form>
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      {lines &&
        (lines.length === 0 ? (
          <p className="text-sm text-slate-500">{t("logs.none")}</p>
        ) : (
          <div className={`${card} overflow-x-auto`}>
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-slate-500">
                <tr>
                  <th className="px-3 py-2">{t("logs.when")}</th>
                  <th className="px-3 py-2">{t("logs.who")}</th>
                  <th className="px-3 py-2">{t("logs.what")}</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id} className="border-t border-slate-100 align-top">
                    <td className="whitespace-nowrap px-3 py-1.5 text-slate-500">
                      {when(l.at)}
                      {l.ip && (
                        <p className="font-mono text-xs text-slate-400" title={t("logs.from")}>
                          {l.ip}
                        </p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5">
                      {l.by ? (
                        <Link
                          href={`/team/${l.by.id}`}
                          className="hover:text-brand-600 hover:underline"
                          title={l.by.email}
                        >
                          {l.by.name}
                          {l.by.id === staff.id && <span className="text-slate-400"> ({t("team.you")})</span>}
                        </Link>
                      ) : (
                        "—"
                      )}
                      {l.about && person && (
                        <p className="text-xs text-slate-500">{t("logs.about", { name: person.name })}</p>
                      )}
                    </td>
                    <td className="w-full max-w-0 px-3 py-1.5">
                      <span className={`mr-2 rounded px-1.5 py-0.5 text-xs ${KIND_TONES[l.kind] ?? ""}`}>
                        {t(`logs.kinds.${l.kind}` as MessageKey)}
                      </span>
                      <span className="font-mono text-xs">{l.action}</span>
                      <LogDetail detail={l.detail} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      {next && (
        <button type="button" className={quiet} disabled={busy} onClick={() => void load(next)}>
          {t("logs.more")}
        </button>
      )}
    </section>
  );
}
