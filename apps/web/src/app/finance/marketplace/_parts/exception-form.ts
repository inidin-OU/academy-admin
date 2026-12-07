/** The exception dialog's state, and a provider's name. */
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { euros, percent, type MarketplaceException, type Provider, type SaleModel } from "@/lib/marketplace";
import { overrideOf, pk, type Override } from "./common";

export const providerName = (x: Provider) => t(pk(`providers.${x}`));

/** The exception dialog's state: the organisation and its overrides; reset empties it, edit fills it from an exception. */
export function useExceptionForm(admin: boolean) {
  const [orgs, setOrgs] = useState<{ id: string; slug: string; name: string }[]>([]);
  const [tenantId, setTenantId] = useState("");
  const [own, setOwn] = useState<Override>("default");
  const [marketplace, setMarketplace] = useState<Override>("default");
  const [model, setModel] = useState<SaleModel | "default">("default");
  const [commission, setCommission] = useState("");
  const [fixed, setFixed] = useState("");
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [note, setNote] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  useEffect(() => {
    if (admin)
      api<{ organisations: { id: string; slug: string; name: string }[] }>("/marketplace/organisations").then(
        (r) => setOrgs(r.organisations),
        () => {},
      );
  }, [admin]);

  const reset = () => {
    setFormOpen(false);
    setTenantId("");
    setOwn("default");
    setMarketplace("default");
    setModel("default");
    setCommission("");
    setFixed("");
    setProviders(null);
    setNote("");
  };
  const edit = (x: MarketplaceException) => {
    setFormOpen(true);
    setTenantId(x.tenantId);
    setOwn(overrideOf(x.allowOwn));
    setMarketplace(overrideOf(x.allowMarketplace));
    setModel(x.saleModel ?? "default");
    setCommission(x.commissionBps === null ? "" : percent(x.commissionBps));
    setFixed(x.commissionFixedCents === null ? "" : euros(x.commissionFixedCents));
    setProviders(x.providers);
    setNote(x.note ?? "");
  };
  return {
    orgs,
    tenantId,
    setTenantId,
    own,
    setOwn,
    marketplace,
    setMarketplace,
    model,
    setModel,
    commission,
    setCommission,
    fixed,
    setFixed,
    providers,
    setProviders,
    note,
    setNote,
    formOpen,
    setFormOpen,
    reset,
    edit,
  };
}

export type ExceptionForm = ReturnType<typeof useExceptionForm>;
