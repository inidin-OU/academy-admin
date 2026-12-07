// Fix the wall clock for the duration of a callback while leaving normal timers available.
import { vi } from "vitest";

/**
 * Runs `fn` with the clock fixed at `iso` (only Date; timers keep running) and gives the real clock back
 * afterwards (ADR 0518, 0535). Together with databaseUrlInZone (helpers.ts) a test fixes both the instant and the
 * zone the database session counts in.
 */
export async function atInstant<T>(iso: string, fn: () => Promise<T> | T): Promise<T> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
  try {
    return await fn();
  } finally {
    vi.useRealTimers();
  }
}
