"use client";

import { Alert, heading, quiet, useData, when } from "@/components/shell";
import { useConfirm } from "@/components/dialog";
import { More } from "@/components/parts";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

/*
 * A monthly offer of newer bases (ADR 0017; plan "Images und Sicherheitswache", step S5): the base an image's newest
 * version pins by digest has a newer build under the same tag, at least a week old. Taking it makes a new version;
 * nodes build it only once someone assigns it, and running courses keep theirs.
 */

interface Offer {
  imageId: string;
  key: string;
  versionNumber: number;
  currentRef: string;
  offeredRef: string;
  builtAt: string;
  foundAt: string;
  /** The security watch has an open high or critical finding for the image. */
  security: boolean;
}
interface Offers {
  check: {
    startedAt: string | null;
    finishedAt: string | null;
    error: string | null;
    counts: { images?: number; bases?: number; offers?: number };
  };
  offers: Offer[];
}

const load = () => api<Offers>("/lab/base-offers");
/** The reference without its digest: the base and its tag. */
const tagOf = (ref: string) => ref.replace(/@sha256:[0-9a-f]{64}$/, "");

export function BaseOffers({ write, onTaken }: { write: boolean; onTaken: () => void }) {
  const ask = useConfirm();
  const { data, error, busy, act } = useData(load);

  async function take(o: Offer) {
    const yes = await ask.confirm({
      title: t("labImages.bases.take"),
      body: t("labImages.bases.takeConfirm", { key: o.key, base: tagOf(o.currentRef) }),
      confirmLabel: t("labImages.bases.take"),
    });
    if (!yes) return;
    await act(() => api(`/lab/images/${o.imageId}/take-base`, { currentRef: o.currentRef }));
    onTaken();
  }

  const check = data?.check;
  return (
    <section className="mb-4 space-y-2">
      <h2 className={`${heading} mb-0`}>{t("labImages.bases.title")}</h2>
      <More text={t("labImages.bases.hint")} />
      <Alert text={error ?? check?.error ?? null} />
      <p className="text-sm text-slate-600">
        {check?.finishedAt
          ? t("labImages.bases.last", { at: when(check.finishedAt), images: check.counts.images ?? 0 })
          : t("labImages.bases.never")}{" "}
        <button
          type="button"
          className={quiet}
          disabled={!write || busy}
          onClick={() => void act(() => api("/lab/base-offers/check", {}))}
        >
          {t("labImages.bases.look")}
        </button>
      </p>
      {data && data.offers.length === 0 && <p className="text-sm text-slate-600">{t("labImages.bases.none")}</p>}
      {data?.offers.map((o) => (
        <div key={`${o.imageId}-${o.currentRef}`} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{o.key}</span>
          <span>
            {t("labImages.bases.offer", { base: tagOf(o.currentRef), at: when(o.builtAt), version: o.versionNumber })}
          </span>
          {o.security && (
            <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs text-red-800">
              {t("labImages.bases.security")}
            </span>
          )}
          <button type="button" className={quiet} disabled={!write || busy} onClick={() => void take(o)}>
            {t("labImages.bases.take")}
          </button>
        </div>
      ))}
      {ask.element}
    </section>
  );
}
