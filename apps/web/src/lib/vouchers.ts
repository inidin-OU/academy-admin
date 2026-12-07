import { centsOf } from "./finance";

/** What a platform voucher is for (the portal's ADR 0222 and 0437); `points` gives course points, handed out free. */
export const VOUCHER_KINDS = ["all", "premium", "organisation_plan", "course_request", "points"] as const;
export type VoucherKind = (typeof VOUCHER_KINDS)[number];

export interface VoucherChoices {
  kind: VoucherKind;
  off: "percent" | "amount";
  duration: "once" | "months";
  who: "anyone" | "learner" | "organisation";
}

/**
 * The body of POST /vouchers from the form's fields. A voucher of points takes its points and days
 * and nothing off a price, is redeemed once and is never for an organisation (the portal's ADR 0437).
 */
export function voucherBody(get: (name: string) => string, c: VoucherChoices): Record<string, unknown> {
  const until = get("validUntil");
  const points = c.kind === "points";
  const who = points && c.who === "organisation" ? "anyone" : c.who;
  return {
    ...(get("code") ? { code: get("code") } : {}),
    ...(points
      ? { points: Number(get("points")), pointsDays: Number(get("pointsDays")) }
      : c.off === "percent"
        ? { percentOff: Number(get("percent")) }
        : { amountOffCents: centsOf(get("amount")) ?? 0, currency: "eur" }),
    appliesTo: c.kind,
    ...(who === "learner"
      ? { learnerEmail: get("target") }
      : who === "organisation"
        ? { organisationSlug: get("target") }
        : {}),
    duration: points ? "once" : c.duration,
    ...(!points && c.duration === "months" ? { durationMonths: Number(get("months")) } : {}),
    // The end of the day chosen, in the browser's time.
    ...(until ? { validUntil: new Date(`${until}T23:59:59`).toISOString() } : {}),
    ...(get("max") ? { maxRedemptions: Number(get("max")) } : {}),
    note: get("note"),
  };
}
