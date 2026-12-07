"use client";

import { useState } from "react";
import { Alert, card, number, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

interface Item {
  kind: string;
  organisation: { id: string; name: string } | null;
  count: number;
  title?: string;
  detail?: string;
  since?: string;
  videoAssetId?: string;
}
const load = () => api<{ items: Item[] }>("/attention");

/** What needs someone's attention across the platform, newest kinds first. */
export default function AttentionPage() {
  return (
    <Shell>
      <AttentionBody />
    </Shell>
  );
}

function AttentionBody() {
  const { data, error, busy, act } = useData(load);
  const operations = useMay("videos");
  const [retried, setRetried] = useState(false);
  const retry = (id: string) => {
    setRetried(false);
    void act(() => api(`/videos/${id}/retry`, {})).then((r) => {
      if (r) setRetried(true);
    });
  };
  return (
    <>
      <Title title={t("attention.title")} intro={t("attention.intro")} />
      <Alert text={error} />
      {retried && (
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          {t("attention.retried")}
        </p>
      )}
      {data &&
        (data.items.length === 0 ? (
          <p className={`${card} px-4 py-6 text-center text-slate-500`}>{t("attention.nothing")}</p>
        ) : (
          <ul className={`${card} divide-y divide-slate-100 text-sm`}>
            {data.items.map((i, n) => (
              <li key={n} className="flex flex-wrap items-baseline gap-x-3 px-4 py-2">
                <span className="font-medium">
                  {t(`attention.kinds.${i.kind}` as MessageKey, { count: number.format(i.count) })}
                </span>
                <span className="text-slate-600">{i.organisation?.name ?? t("attention.platform")}</span>
                {i.title && <span className="text-slate-600">· {i.title}</span>}
                {i.since && (
                  <span className="text-xs text-slate-400">{t("attention.since", { at: when(i.since) })}</span>
                )}
                {i.kind === "media_failed" && i.videoAssetId && operations && (
                  <button
                    type="button"
                    className={`${quiet} ml-auto`}
                    disabled={busy}
                    onClick={() => retry(i.videoAssetId!)}
                  >
                    {t("attention.retry")}
                  </button>
                )}
                {i.detail && (
                  <p className="w-full truncate font-mono text-xs text-slate-500" title={i.detail}>
                    {i.detail}
                  </p>
                )}
              </li>
            ))}
          </ul>
        ))}
    </>
  );
}
