"use client";

/** A metric's course over the history's period as a small chart: its own part, since it draws the SVG. */
import { t, type MessageKey } from "@/lib/i18n";
import { format } from "@/lib/dates";
import { Chip } from "./meter";
import { show, type Point, type Summary } from "./model";

/**
 * A metric over the period: the mean as a line, the peaks as a band, the limit and where watching starts; its mean,
 * peak and last value.
 */
export function Trend({
  metric,
  points,
  summary,
  warnShare,
  long,
}: {
  metric: "load" | "memory" | "disk";
  points: Point[];
  summary: Summary | null;
  warnShare: number;
  long: boolean;
}) {
  if (!summary || !points.length) return null;
  const peakKey = `${metric}Peak` as const;
  const top = Math.max(summary.limit * 1.1, ...points.map((p) => p[peakKey]));
  const x = (i: number) => (i / Math.max(1, points.length - 1)) * 300;
  const y = (v: number) => 60 - (v / top) * 58;
  const mean = points.map((p, i) => `${x(i)},${y(p[metric])}`).join(" ");
  const band = [
    ...points.map((p, i) => `${x(i)},${y(p[peakKey])}`),
    ...[...points].reverse().map((p, i) => `${x(points.length - 1 - i)},${y(p[metric])}`),
  ].join(" ");
  const label = t(`server.metrics.${metric}` as MessageKey);
  const at = (iso: string) =>
    format(iso, long ? { day: "2-digit", month: "short" } : { hour: "2-digit", minute: "2-digit" });
  return (
    <div className="grid gap-2 sm:grid-cols-[7rem_1fr_13rem] sm:items-center">
      <div className="flex items-center gap-2">
        <span className="font-medium">{label}</span>
        <Chip level={summary.level} />
      </div>
      <div>
        <svg
          viewBox="0 0 300 60"
          className="h-16 w-full"
          role="img"
          aria-label={t("server.trendLabel", {
            metric: label,
            mean: show(metric, summary.mean),
            peak: show(metric, summary.peak),
          })}
          preserveAspectRatio="none"
        >
          <line
            x1="0"
            x2="300"
            y1={y(summary.limit)}
            y2={y(summary.limit)}
            stroke="currentColor"
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
            className="text-red-400"
          />
          <line
            x1="0"
            x2="300"
            y1={y(summary.limit * warnShare)}
            y2={y(summary.limit * warnShare)}
            stroke="currentColor"
            strokeDasharray="2 3"
            vectorEffect="non-scaling-stroke"
            className="text-amber-400"
          />
          <polygon points={band} className="fill-brand-600/10" />
          <polyline
            points={mean}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
            className="text-brand-600"
          />
        </svg>
        <div className="flex justify-between text-[11px] text-slate-400">
          <span>{at(points[0]!.at)}</span>
          <span>{at(points[points.length - 1]!.at)}</span>
        </div>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-xs tabular-nums">
        <dt className="text-slate-500">{t("server.mean")}</dt>
        <dd>{show(metric, summary.mean)}</dd>
        <dt className="text-slate-500">{t("server.peak")}</dt>
        <dd>
          {show(metric, summary.peak)} · {at(summary.peakAt)}
        </dd>
        <dt className="text-slate-500">{t("server.now")}</dt>
        <dd>{show(metric, summary.last)}</dd>
      </dl>
    </div>
  );
}
