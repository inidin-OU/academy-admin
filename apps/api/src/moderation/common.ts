/** Small helpers the moderation views and routes share: the id in the address, times, payloads, older portals. */
import { z } from "zod";
import { AuthError } from "../auth.js";

/** A route's id in the address. */
export const Id = z.object({ id: z.uuid() });
/** A stored time as ISO text, or null. */
export const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);
/** Without the access fields: what goes into a job's payload. */
export const payloadOf = (body: Record<string, unknown>) => {
  const { accessPurpose: _p, accessNote: _n, ticket: _t, ...rest } = body;
  return rest;
};
/** A time the team entered, as UTC ISO text, or null. */
export const utc = (s: string | null) => (s ? new Date(s).toISOString() : null);

/** A table of the portal's that this database doesn't have yet. */
export async function newerPortal<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "42P01" || code === "42703")
      throw new AuthError(
        409,
        "portal_outdated",
        "update the portal first: it keeps the notices and statements of reasons (its migration 0380)",
      );
    throw err;
  }
}
