"use client";

import { quiet } from "@/components/shell";
import { useConfirm } from "@/components/dialog";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { MarketplaceException } from "@/lib/marketplace";

/** Removing an exception, asked first: the organisation falls back to the defaults, its own terms as an announced change while the marketplace is on. */
export function RemoveException({
  x,
  enabled,
  busy,
  act,
}: {
  x: MarketplaceException;
  enabled: boolean;
  busy: boolean;
  act: <R>(fn: () => Promise<R>) => Promise<R | undefined>;
}) {
  const ask = useConfirm();
  async function remove() {
    const body = t(enabled ? "marketplace.exceptions.removeConfirm" : "marketplace.exceptions.removeConfirmOff", {
      name: x.name,
    });
    if (!(await ask.confirm({ title: t("marketplace.exceptions.remove"), body, danger: true }))) return;
    await act(() => api(`/marketplace/exceptions/${x.tenantId}`, undefined, "DELETE"));
  }
  return (
    <>
      {ask.element}
      <button type="button" className={quiet} disabled={busy} onClick={() => void remove()}>
        {t("marketplace.exceptions.remove")}
      </button>
    </>
  );
}
