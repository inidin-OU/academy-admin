"use client";

/** The verdict on top of the server page: its own part, since it gathers every reason from all hosts. */
import { bytes, when } from "@/components/shell";
import { t, type MessageKey } from "@/lib/i18n";
import { percent, show, type Status } from "./model";
import { TONE } from "./tone";

/** The one line that says whether anyone has to act: green, yellow or red, and why. */
export function Verdict({ status }: { status: Status }) {
  const tone = TONE[status.level];
  const reasons = [
    ...status.hosts.flatMap((h) =>
      h.stale
        ? [t("server.reasons.stale", { host: h.host, at: when(h.sampledAt) })]
        : h.reachable === false
          ? [
              t("server.reasons.unreachable", {
                host: h.host,
                address: h.address ?? "",
                since: when(h.unreachableSince),
              }),
            ]
          : [
              ...h.checks
                .filter((c) => c.level !== "ok")
                .map((c) =>
                  t("server.reasons.metric", {
                    metric: t(`server.metrics.${c.metric}` as MessageKey),
                    detail: c.detail ? ` ${c.detail}` : "",
                    host: h.host,
                    value: show(c.metric, c.value),
                    limit: show(c.metric, c.limit),
                  }),
                ),
              ...h.failedServices.map((s) => t("server.reasons.unit", { unit: s, host: h.host })),
              ...(h.redis && !h.redis.reachable ? [t("server.reasons.redis", { host: h.host })] : []),
              ...h.dataDirs
                .filter((x) => x.level !== "ok")
                .map((x) => t("server.reasons.dataDir", { dir: x.path, host: h.host, free: bytes(x.freeBytes) })),
              ...h.dataFolders
                .filter((f) => !f.onDataDir)
                .map((f) => t("server.reasons.dataFolder", { folder: f.folder, host: h.host })),
            ],
    ),
    ...(status.database.level !== "ok"
      ? [
          t("server.reasons.connections", {
            value: percent(status.database.connectionsShare),
            limit: percent(status.limits.connections),
          }),
        ]
      : []),
    ...(status.hosts.length === 0 ? [t("server.noHosts")] : []),
    ...status.alerts
      .filter((a) => a.metric === "service")
      .map((a) => t("server.reasons.service", { service: a.detail ?? "", host: a.host })),
  ];
  return (
    <section role="status" className={`flex items-start gap-3 rounded-2xl border px-4 py-3 ${tone.band}`}>
      <span className={`mt-1 size-3.5 shrink-0 rounded-full ${tone.dot}`} aria-hidden />
      <div className={`text-sm ${tone.text}`}>
        <p className="text-base font-semibold">{t(`server.levels.${status.level}` as MessageKey)}</p>
        <p>{t(`server.levelHints.${status.level}` as MessageKey)}</p>
        {reasons.length > 0 && (
          <ul className="mt-1 list-disc pl-5">
            {reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
        <p className="mt-1 text-xs opacity-75">{t("server.checked", { at: when(status.checkedAt) })}</p>
      </div>
    </section>
  );
}
