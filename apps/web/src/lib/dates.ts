import { browserZone, civilNoon, dayIn, fromZonedInput, toZonedInput, viewerZone } from "./time-zone";

/**
 * Every date and time the console shows, in the viewer's zone (ADR 0021, addendum Z7; the portal's ADR 0535): the
 * zone the team member chose on their account page, else their device's. The shell sets it once /api/me answered,
 * before any page renders; until then (the sign-in pages) it is the device's. Instants are formatted in that zone;
 * calendar days (`YYYY-MM-DD`, a date column) are civil dates and shown as that day in every zone.
 */
let chosen: string | null = null;

/** Takes the zone the member chose (null: automatic, the device's). */
export function setViewerZone(zone: string | null | undefined): void {
  chosen = zone ?? null;
}

/** The zone times are shown in now. */
export const shownZone = (): string => viewerZone(chosen);

/** The zone the member chose, or null when the device's counts. */
export const chosenZone = (): string | null => chosen;

/** The device's own zone, for "Automatic (…)". */
export const deviceZone = (): string => browserZone();

const valid = (at: string | Date) => {
  const d = typeof at === "string" ? new Date(at) : at;
  return Number.isNaN(d.getTime()) ? null : d;
};

/** An instant with its date and time ("03/12/2026, 14:05:00"); a dash for none. */
export function when(at: string | Date | null | undefined): string {
  const d = at ? valid(at) : null;
  return d ? d.toLocaleString("en-GB", { timeZone: shownZone() }) : "—";
}

/** The day of an instant ("03/12/2026", or as `options` say); a dash for none. */
export function date(at: string | Date | null | undefined, options: Intl.DateTimeFormatOptions = {}): string {
  const d = at ? valid(at) : null;
  return d ? d.toLocaleDateString("en-GB", { ...options, timeZone: shownZone() }) : "—";
}

/** The day of an instant as "3 Dec 2026"; a dash for none. */
export const mediumDate = (at: string | Date | null | undefined): string => date(at, { dateStyle: "medium" });

/** An instant as `options` say (a time, day and month …), in the viewer's zone; a dash for none. */
export function format(at: string | Date | null | undefined, options: Intl.DateTimeFormatOptions): string {
  const d = at ? valid(at) : null;
  return d ? d.toLocaleString("en-GB", { ...options, timeZone: shownZone() }) : "—";
}

/** A calendar day (`YYYY-MM-DD`, also the start of a longer ISO text) as that day everywhere; a dash for none. */
export function day(value: string | null | undefined, options: Intl.DateTimeFormatOptions = {}): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return "—";
  return civilNoon(value).toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });
}

/** A calendar month (`YYYY-MM`) as "December 2026". */
export const month = (value: string): string =>
  /^\d{4}-\d{2}/.test(value) ? day(`${value.slice(0, 7)}-01`, { month: "long", year: "numeric" }) : "—";

/** The calendar day (`YYYY-MM-DD`) an instant falls on for the viewer. */
export const dayOf = (at: string | Date): string => dayIn(shownZone(), typeof at === "string" ? new Date(at) : at);

/** Today for the viewer, as `YYYY-MM-DD` (a date input's minimum or default). */
export const today = (now: Date = new Date()): string => dayIn(shownZone(), now);

/** An end that is a calendar day (a plan given by hand) or an instant (a subscription's period end), as a date. */
export const dayOrDate = (value: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? day(value) : date(value));

/** The value of a `datetime-local` input for an instant: the wall clock in the viewer's zone (no zone in the value). */
export const toInput = (at: string | Date | null | undefined): string => toZonedInput(at, shownZone());

/**
 * The instant a `datetime-local` value means in the viewer's zone, ISO; null when empty. The hour the clocks go
 * back: the first; a time the clocks skip: moved on by the gap (time-zone.ts).
 */
export const fromInput = (value: string): string | null => fromZonedInput(value, shownZone());
