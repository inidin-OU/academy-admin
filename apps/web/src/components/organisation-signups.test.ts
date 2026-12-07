// Covers “unconfirmed sign-ups on the page”, including the case “say the time left in days, hours and minutes, and how long ago it ran out”.
import { describe, expect, it } from "vitest";
import { span, timeLeft, waitingCount, type Signup } from "./organisation-signups";

describe("unconfirmed sign-ups on the page", () => {
  it("say the time left in days, hours and minutes, and how long ago it ran out", () => {
    const now = Date.parse("2026-11-23T12:00:00Z");
    expect(span(5 * 60_000)).toBe("5 min");
    expect(span(3 * 3_600_000 + 20 * 60_000)).toBe("3 h 20 min");
    expect(span(2 * 86_400_000 + 4 * 3_600_000)).toBe("2 d 4 h");
    expect(timeLeft(new Date(now + 3_600_000).toISOString(), now)).toBe("1 h left");
    expect(timeLeft(new Date(now - 90 * 60_000).toISOString(), now)).toBe("time ran out 1 h 30 min ago");
  });

  it("count those that need someone, not the ones being confirmed right now", () => {
    const one = (state: Signup["state"]) => ({ state }) as Signup;
    expect(
      waitingCount({ available: true, signups: [one("waiting"), one("stuck"), one("confirming"), one("expired")] }),
    ).toBe(3);
    expect(waitingCount(null)).toBeUndefined();
  });
});
