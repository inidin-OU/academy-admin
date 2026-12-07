/** Small helpers of the kits store: dates, not found, invalid. */
import { AuthError } from "../auth.js";

export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
export const notFound = (what: string) => new AuthError(404, "not_found", `${what} not found`);
export const invalid = (message: string) => new AuthError(400, "validation_failed", message);
