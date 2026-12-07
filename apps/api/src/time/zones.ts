import { isIanaZone, platformTimeZone } from "./platform-zone.js";

/**
 * The same as the portal's apps/api/src/time/zones.ts (keep them equal).
 *
 * Whose zone a calendar boundary counts in (the portal's ADR 0535): whoever initiates the action decides it.
 * - operation: the platform's own processes (maintenance, clean-up runs, its own counters and costs):
 *   the platform zone, PLATFORM_TIME_ZONE;
 * - customer: what an organisation or a person uses, has run for it or has as a deadline: their zone;
 * - company: what the company behind the platform issues (invoices, numbering, payouts, seller, DAC7 and DSA
 *   reports): its seat's zone, UTC.
 */
export type Stage = "operation" | "customer" | "company";

/** The zone of the company behind the platform. Set COMPANY_TIME_ZONE for the operator; defaults to UTC. */
export const COMPANY_TIME_ZONE = process.env.COMPANY_TIME_ZONE || "UTC";
if (!isIanaZone(COMPANY_TIME_ZONE)) throw new Error("COMPANY_TIME_ZONE must be an IANA time zone");

/** The zone of a stage; a customer's boundary needs the customer's zone (zoneOfPerson, zoneOfTenant: bundle Z2). */
export function zoneOf(stage: Stage, customerZone?: string | null): string {
  if (stage === "operation") return platformTimeZone();
  if (stage === "company") return COMPANY_TIME_ZONE;
  if (!customerZone) throw new Error("a customer's boundary needs the customer's zone");
  return customerZone;
}

/**
 * A person's effective zone (ADR 0535, point 5): the one they chose, else the one their device last reported,
 * else their active organisation's, else the platform's. A value that isn't an IANA zone is skipped.
 */
export function effectiveZone(z: {
  chosen?: string | null;
  detected?: string | null;
  tenant?: string | null;
  platform?: string;
}): string {
  for (const zone of [z.chosen, z.detected, z.tenant]) if (zone && isIanaZone(zone)) return zone;
  return z.platform ?? platformTimeZone();
}
