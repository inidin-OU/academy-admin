/**
 * What the portal's /readyz warns the operator about, e.g. "platform_tables_in_both_schemas: beta_codes" (portal
 * ADR 0449 addendum): the portal stays ready and says so there. Read from FLEET_EXPORTER_READY_URL, which nginx
 * answers to the console; empty when it is not set, doesn't answer or warns of nothing. At most ten, each cut.
 */
export async function portalWarnings(url: string | null, fetcher: typeof fetch = fetch): Promise<string[]> {
  if (!url) return [];
  try {
    const res = await fetcher(url, { signal: AbortSignal.timeout(3000), redirect: "manual" });
    if (!res.ok) return [];
    const body = (await res.json()) as { warnings?: unknown };
    if (!Array.isArray(body.warnings)) return [];
    return body.warnings
      .filter((w): w is string => typeof w === "string" && w.length > 0)
      .slice(0, 10)
      .map((w) => w.slice(0, 300));
  } catch {
    return [];
  }
}
