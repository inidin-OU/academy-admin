/** The payout settings' form: the values as typed, what a save sends, and whether it differs from what is saved. */
import { useEffect, useState } from "react";
import { bps, cents, euros, percent, type MarketplaceView, type Payouts } from "@/lib/marketplace";

export const accountOf = (v: MarketplaceView) => ({
  name: v.payouts.payoutAccount?.name ?? "",
  iban: v.payouts.payoutAccount?.iban ?? "",
  bic: v.payouts.payoutAccount?.bic ?? "",
});
export const issuerOf = (v: MarketplaceView) => ({
  name: v.payouts.issuer?.name ?? "",
  address: v.payouts.issuer?.address ?? "",
  vatNumber: v.payouts.issuer?.vatNumber ?? "",
  registrationNumber: v.payouts.issuer?.registrationNumber ?? "",
});
type Account = ReturnType<typeof accountOf>;
type Issuer = ReturnType<typeof issuerOf>;

/** The form as the API takes it: euros and percent back to cents and basis points, empty accounts left out. */
export const payoutsOf = ({
  payouts: x,
  commission: c,
  fixed: f,
  minimum: min,
  account: acc,
  issuer: iss,
}: {
  payouts: Payouts;
  commission: string;
  fixed: string;
  minimum: string;
  account: Account;
  issuer: Issuer;
}): Payouts => ({
  ...x,
  commission: { ...x.commission, bps: bps(c), fixedCents: cents(f) },
  minimumCents: cents(min),
  payoutAccount:
    acc.name.trim() && acc.iban.trim()
      ? { name: acc.name.trim(), iban: acc.iban.trim(), bic: acc.bic.trim() || null }
      : null,
  issuer: iss.name.trim()
    ? {
        name: iss.name.trim(),
        address: iss.address.trim(),
        vatNumber: iss.vatNumber.trim() || null,
        registrationNumber: iss.registrationNumber.trim() || null,
      }
    : null,
});

/** The form's state, reset when the saved settings change. */
export function usePayoutForm(view: MarketplaceView) {
  const [p, setP] = useState<Payouts>(view.payouts);
  const [commission, setCommission] = useState(percent(view.payouts.commission.bps));
  const [fixed, setFixed] = useState(euros(view.payouts.commission.fixedCents));
  const [minimum, setMinimum] = useState(euros(view.payouts.minimumCents));
  const [account, setAccount] = useState(accountOf(view));
  const [issuer, setIssuer] = useState(issuerOf(view));
  useEffect(() => {
    setP(view.payouts);
    setCommission(percent(view.payouts.commission.bps));
    setFixed(euros(view.payouts.commission.fixedCents));
    setMinimum(euros(view.payouts.minimumCents));
    setAccount(accountOf(view));
    setIssuer(issuerOf(view));
  }, [view]);

  const set = <K extends keyof Payouts>(k: K, v: Payouts[K]) => setP((x) => ({ ...x, [k]: v }));
  const draft = payoutsOf({ payouts: p, commission, fixed, minimum, account, issuer });
  const dirty =
    JSON.stringify(draft) !==
    JSON.stringify(
      payoutsOf({
        payouts: view.payouts,
        commission: percent(view.payouts.commission.bps),
        fixed: euros(view.payouts.commission.fixedCents),
        minimum: euros(view.payouts.minimumCents),
        account: accountOf(view),
        issuer: issuerOf(view),
      }),
    );
  return {
    p,
    set,
    commission,
    setCommission,
    fixed,
    setFixed,
    minimum,
    setMinimum,
    account,
    setAccount,
    issuer,
    setIssuer,
    draft,
    dirty,
  };
}

export type PayoutForm = ReturnType<typeof usePayoutForm>;
