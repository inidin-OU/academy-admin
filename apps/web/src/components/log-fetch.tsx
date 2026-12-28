"use client";

// A server's info lines on demand (ADR 0052): a fetch's answer per server, and the button that fetches one request's
// lines from every server (on an error's page and a request's page).
import { useEffect, useState } from "react";
import { Alert, card, quiet, useMay, when } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { apiErrorText, t, type MessageKey } from "@/lib/i18n";
import { pending, POLL_MS, type FetchStarted, type FetchedServer, type LogFetch } from "@/lib/log-fetch";
import { levelTone } from "@/lib/ops-events";

/** A fetch's answer: asked again every few seconds until every server answered. */
export function FetchedLines({ id }: { id: string }) {
  const [fetch, setFetch] = useState<LogFetch | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api<{ fetch: LogFetch }>(`/logs/fetches/${id}`).then(
        (r) => {
          if (stop) return;
          setFetch(r.fetch);
          if (!r.fetch.done) timer = setTimeout(() => void load(), POLL_MS);
        },
        (err: unknown) => setError(apiErrorText(err instanceof ApiError ? err : null)),
      );
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [id]);
  return (
    <div className="space-y-3">
      <Alert text={error} />
      {fetch && (
        <p className="text-xs text-slate-500">
          {t("serverLogs.window", { from: when(fetch.from), to: when(fetch.to) })}
          {!fetch.done && <> · {t("serverLogs.waiting")}</>}
        </p>
      )}
      {fetch?.servers.map((s) => (
        <ServerLines key={s.address} server={s} />
      ))}
      {fetch && fetch.servers.length === 0 && <p className="text-sm text-slate-500">{t("serverLogs.noServers")}</p>}
    </div>
  );
}

/** One server's answer: its state, the helper's note and the lines, newest last. */
function ServerLines({ server: s }: { server: FetchedServer }) {
  return (
    <section className={`${card} space-y-2 p-3`}>
      <p className="flex flex-wrap items-baseline gap-2 text-sm">
        <span className="font-semibold">{s.host}</span>
        <span className="text-xs text-slate-400">{s.address}</span>
        <span
          className={`text-xs ${pending(s) ? "text-amber-700" : s.state === "done" ? "text-emerald-700" : "text-red-700"}`}
        >
          {t(`serverLogs.states.${s.state}` as MessageKey)}
        </span>
        {s.note && <span className="text-xs text-slate-500">{s.note}</span>}
      </p>
      {s.lines.length > 0 && (
        <div className="max-h-[32rem] overflow-auto">
          <table className="w-full font-mono text-xs">
            <tbody>
              {s.lines.map((l, i) => (
                <tr key={i} className="border-t border-slate-100 align-top">
                  <td className="py-0.5 pr-2 whitespace-nowrap text-slate-500">{l.time ? when(l.time) : ""}</td>
                  <td className="py-0.5 pr-2">
                    <span className={`rounded px-1 ${levelTone(l.level)}`}>{l.level}</span>
                  </td>
                  <td className="py-0.5 pr-2 text-slate-600">{l.component}</td>
                  <td className="py-0.5 break-all">
                    {l.msg}
                    {l.stack && (
                      <details>
                        <summary className="cursor-pointer text-slate-500">{t("serverLogs.stack")}</summary>
                        <pre className="whitespace-pre-wrap">{l.stack}</pre>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {s.state === "done" && s.lines.length === 0 && (
        <p className="text-xs text-slate-500">{t("serverLogs.noLines")}</p>
      )}
    </section>
  );
}

/** "Fetch this request's lines from every server": for those who may fetch servers' lines (administrators). */
export function RequestLines({ requestId }: { requestId: string }) {
  const may = useMay("serverLogs");
  const [started, setStarted] = useState<FetchStarted | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!may) return null;
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ fetch: FetchStarted }>(`/logs/requests/${encodeURIComponent(requestId)}/fetch`, {});
      setStarted(r.fetch);
    } catch (err) {
      setError(apiErrorText(err instanceof ApiError ? err : null));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">{t("serverLogs.request.title")}</h2>
      <p className="text-sm text-slate-500">{t("serverLogs.request.intro")}</p>
      <button type="button" className={quiet} disabled={busy} onClick={() => void start()}>
        {t("serverLogs.request.fetch")}
      </button>
      <Alert text={error} />
      {started && started.busy.length > 0 && (
        <p className="text-xs text-amber-800">{t("serverLogs.busy", { servers: started.busy.join(", ") })}</p>
      )}
      {started && <FetchedLines id={started.id} />}
    </section>
  );
}
