/** Mollie: whether a key is a test key, and the organisation a key belongs to. Its own part as the smallest provider. */
import { fail, send } from "./common.js";

// ── Mollie ──────────────────────────────────────────────────────────────

/** Whether a Mollie key is a test key. */
export const isMollieTestKey = (apiKey: string) => apiKey.startsWith("test_");
/** The start and end of a Mollie key, to show which one is stored without showing it. */
export const mollieKeyHint = (apiKey: string) => `${apiKey.slice(0, 7)}…${apiKey.slice(-4)}`;

/** The organisation a Mollie API key belongs to (the portal's currentOrganization). */
export async function mollieOrganization(apiUrl: string, apiKey: string): Promise<{ id: string; name: string | null }> {
  const r = await send("Mollie", `${apiUrl}/v2/organizations/me`, { headers: { authorization: `Bearer ${apiKey}` } }, [
    apiKey,
  ]);
  if (!r.ok)
    throw fail("Mollie", r.status, String(r.json.detail ?? r.json.title ?? `Mollie answered ${r.status}`), [apiKey]);
  return { id: String(r.json.id), name: typeof r.json.name === "string" ? r.json.name : null };
}
