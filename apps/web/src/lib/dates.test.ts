// Covers “dates in the viewer's zone”, including the case “shows an instant in the chosen zone, else the device's”.
import { afterEach, describe, expect, it } from "vitest";
import {
  date,
  day,
  dayOf,
  dayOrDate,
  format,
  fromInput,
  month,
  setViewerZone,
  shownZone,
  toInput,
  today,
  when,
} from "./dates";
import { isoOf } from "./moderation";
import { browserZone } from "./time-zone";

// Every date and time of the console in the viewer's zone (ADR 0021, addendum Z7): the zone the member chose, else
// the device's; calendar days the same in every zone. Fixed instants only, never the real clock.

afterEach(() => setViewerZone(null));

describe("dates in the viewer's zone", () => {
  it("shows an instant in the chosen zone, else the device's", () => {
    setViewerZone(null);
    expect(shownZone()).toBe(browserZone());
    setViewerZone("Pacific/Auckland");
    expect(shownZone()).toBe("Pacific/Auckland");
    // A name the browser doesn't know falls back to the device's.
    setViewerZone("Mars/Olympus_Mons");
    expect(shownZone()).toBe(browserZone());
  });

  it("formats one instant in Paris, New York, Kolkata and Auckland", () => {
    const at = "2026-12-02T13:05:00.000Z";
    const cases: [string, string][] = [
      ["Europe/Paris", "02/12/2026, 14:05:00"],
      ["America/New_York", "02/12/2026, 08:05:00"],
      ["Asia/Kolkata", "02/12/2026, 18:35:00"],
      ["Pacific/Auckland", "03/12/2026, 02:05:00"],
    ];
    for (const [zone, text] of cases) {
      setViewerZone(zone);
      expect(when(at)).toBe(text);
    }
    expect(when(null)).toBe("—");
    expect(when("not a time")).toBe("—");
  });

  it("puts the hour before midnight UTC on the next day east of UTC", () => {
    const at = "2026-12-02T23:30:00.000Z";
    setViewerZone("UTC");
    expect(date(at)).toBe("02/12/2026");
    expect(dayOf(at)).toBe("2026-12-02");
    setViewerZone("Europe/Paris");
    expect(date(at)).toBe("03/12/2026");
    expect(dayOf(at)).toBe("2026-12-03");
    expect(today(new Date(at))).toBe("2026-12-03");
    setViewerZone("America/New_York");
    expect(today(new Date(at))).toBe("2026-12-02");
    expect(date(at, { day: "numeric", month: "short", year: "numeric" })).toBe("2 Dec 2026");
  });

  it("follows the change of time in Paris (29 March and 25 October 2026)", () => {
    setViewerZone("Europe/Paris");
    expect(format("2026-03-29T00:30:00Z", { hour: "2-digit", minute: "2-digit" })).toBe("01:30");
    expect(format("2026-03-29T01:30:00Z", { hour: "2-digit", minute: "2-digit" })).toBe("03:30");
    expect(format("2026-10-25T00:30:00Z", { hour: "2-digit", minute: "2-digit" })).toBe("02:30");
    expect(format("2026-10-25T01:30:00Z", { hour: "2-digit", minute: "2-digit" })).toBe("02:30");
    expect(format("2026-10-25T02:30:00Z", { hour: "2-digit", minute: "2-digit" })).toBe("03:30");
  });

  it("shows a calendar day as that day in every zone", () => {
    for (const zone of ["Pacific/Auckland", "America/New_York", "Pacific/Pago_Pago", "Pacific/Kiritimati"]) {
      setViewerZone(zone);
      expect(day("2026-12-03")).toBe("03/12/2026");
      expect(day("2026-12-03", { day: "numeric", month: "short" })).toBe("3 Dec");
      expect(month("2026-12")).toBe("December 2026");
      expect(month("2026-12-01")).toBe("December 2026");
    }
    expect(day(null)).toBe("—");
  });

  it("reads and fills date-and-time inputs in the viewer's zone, not the browser's", () => {
    const cases: [string, string, string][] = [
      ["Europe/Paris", "2026-12-02T14:00", "2026-12-02T13:00:00.000Z"],
      ["America/New_York", "2026-12-02T14:00", "2026-12-02T19:00:00.000Z"],
      ["Asia/Kolkata", "2026-12-02T14:00", "2026-12-02T08:30:00.000Z"],
      ["Pacific/Auckland", "2026-12-03T00:30", "2026-12-02T11:30:00.000Z"],
    ];
    for (const [zone, wall, iso] of cases) {
      setViewerZone(zone);
      expect(fromInput(wall)).toBe(iso);
      expect(toInput(iso)).toBe(wall);
      // The moderation forms read their times the same way.
      expect(isoOf(wall)).toBe(iso);
    }
    expect(fromInput("")).toBeNull();
    expect(isoOf("")).toBeNull();
    expect(toInput(null)).toBe("");
    // The hour before midnight UTC fills tomorrow's date in Paris.
    setViewerZone("Europe/Paris");
    expect(toInput("2026-12-02T23:30:00.000Z")).toBe("2026-12-03T00:30");
  });

  it("keeps a window's wall clock over the change of time in Paris", () => {
    setViewerZone("Europe/Paris");
    expect(fromInput("2026-03-29T18:00")).toBe("2026-03-29T16:00:00.000Z");
    // 02:30 on 29 March doesn't exist: moved on to 03:30 summer time; 02:30 on 25 October: the first.
    expect(fromInput("2026-03-29T02:30")).toBe("2026-03-29T01:30:00.000Z");
    expect(fromInput("2026-10-25T02:30")).toBe("2026-10-25T00:30:00.000Z");
    expect(fromInput("2026-10-25T18:00")).toBe("2026-10-25T17:00:00.000Z");
  });

  it("shows an end as a calendar day or as an instant's day, by what it is", () => {
    setViewerZone("America/New_York");
    expect(dayOrDate("2026-12-31")).toBe("31/12/2026");
    // A period end at 03:00 UTC on 1 January is still 31 December in New York.
    expect(dayOrDate("2027-01-01T03:00:00+00:00")).toBe("31/12/2026");
  });
});
