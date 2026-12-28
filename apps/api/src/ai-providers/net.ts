/** The console's calls to AI providers: who calls, the servers, and outbound requests that never reach private addresses (the portal's outboundFetch). */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";
import { AuthError } from "../auth.js";
import { VENDOR_NAMES, type AiVendor } from "../ai-catalog.js";
import { ProviderError, providerCode } from "../web-search.js";
import { thirdPartyTls } from "../pq-tls.js";
import { debugIgnored, unreadBody } from "../ignored.js";

export interface AiUrls {
  anthropicUrl: string;
  openaiUrl: string;
  mistralUrl: string;
  geminiUrl: string;
}

/** Who calls: the vendors' addresses, and whether private addresses are refused (production). */
export interface Caller {
  urls: AiUrls;
  production: boolean;
}

/** A provider's address and key, as a connection keeps them. */
export interface Server {
  vendor: AiVendor;
  endpoint: string | null;
  apiKey: string | null;
}

// ── Outbound requests (the portal's outboundFetch) ──

export const privateV4 = (ip: string) => {
  const [a, b] = ip.split(".").map(Number) as [number, number];
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    a >= 224 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19))
  );
};
export const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
export const specialV6 = new BlockList();
for (const [ip, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const)
  specialV6.addSubnet(ip, prefix, "ipv6");
export const privateV6 = (ip: string) => isIP(ip) !== 6 || !globalV6.check(ip, "ipv6") || specialV6.check(ip, "ipv6");
export const isPrivateAddress = (ip: string) => (isIP(ip) === 4 ? privateV4(ip) : privateV6(ip));

/** A DNS lookup that refuses names resolving to a private address, at the moment the socket connects. */
export function checkedLookup(allowPrivate: boolean) {
  return (hostname: string, options: { all?: boolean }, cb: (...args: unknown[]) => void) =>
    dnsLookup(hostname, { all: true }, (err, list: LookupAddress[]) => {
      if (err) return cb(err);
      if (!allowPrivate && list.some((a) => isPrivateAddress(a.address)))
        return cb(Object.assign(new Error(`${hostname} resolves to a private address`), { code: "EPRIVATE" }));
      if (options.all) return cb(null, list);
      cb(null, list[0]!.address, list[0]!.family);
    });
}

/** The agents made so far, by protocol and whether private addresses are allowed, kept for reuse. */
export const agents = new Map<string, http.Agent>();
/** The kept HTTP(S) agent for a protocol, made once: TLS from the pq-tls helper, private addresses refused unless allowed. */
export function agentFor(protocol: string, allowPrivate: boolean): http.Agent {
  const key = `${protocol}${allowPrivate}`;
  let agent = agents.get(key);
  if (!agent) {
    const options = { keepAlive: true, lookup: checkedLookup(allowPrivate) as never };
    // TLS 1.3 with the post-quantum hybrid first (ADR 0030); a provider without it is logged.
    agent = protocol === "https:" ? new https.Agent(thirdPartyTls(options)) : new http.Agent(options);
    agents.set(key, agent);
  }
  return agent;
}

/**
 * fetch to a provider: public addresses only in production (checked when the socket connects), and
 * no redirect followed (a key must not travel elsewhere). Answers like fetch's.
 */
export async function outbound(caller: Caller, input: string, init: RequestInit = {}): Promise<Response> {
  const allowPrivate = !caller.production;
  const first = new Request(input, init);
  const body = first.body ? Buffer.from(await first.arrayBuffer()) : undefined;
  const url = new URL(first.url);
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new TypeError(`fetch failed: ${url.protocol} addresses are not allowed`);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!allowPrivate && isIP(host) && isPrivateAddress(host))
    throw new TypeError(`fetch failed: ${host} is a private address`);
  const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const req = client.request(
      url,
      {
        method: first.method,
        headers: { ...Object.fromEntries(first.headers), ...(body ? { "content-length": String(body.length) } : {}) },
        agent: agentFor(url.protocol, allowPrivate),
        ...(init.signal ? { signal: init.signal } : {}),
      },
      resolve,
    );
    req.on("error", (err: NodeJS.ErrnoException) =>
      reject(new TypeError(`fetch failed: ${err.message}`, { cause: err })),
    );
    req.end(body);
  });
  if (res.statusCode && [301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
    res.resume();
    throw new TypeError("fetch failed: the server answered with a redirect");
  }
  const headers = new Headers();
  for (let i = 0; i < res.rawHeaders.length; i += 2) headers.append(res.rawHeaders[i]!, res.rawHeaders[i + 1]!);
  const status = res.statusCode ?? 502;
  const empty = status === 204 || status === 205 || status === 304;
  if (empty) res.resume();
  return new Response(empty ? null : (Readable.toWeb(res) as ReadableStream), {
    status,
    statusText: res.statusMessage ?? "",
    headers,
  });
}

/** What a provider said when it refused a call: its error message, else its text, else its status. */
export function refusalMessage(provider: string, status: number, json: unknown, text: string): string {
  const j = json as
    { error?: { message?: string } | string; message?: string; detail?: string; title?: string } | undefined;
  return (
    (typeof j?.error === "object" ? j.error?.message : typeof j?.error === "string" ? j.error : undefined) ??
    j?.message ??
    j?.detail ??
    j?.title ??
    (text.slice(0, 300) || `${provider} answered ${status}`)
  );
}

/** One JSON call to a provider API (the portal's providerCall); error answers become ProviderError with the provider's message. */
export async function providerCall<T>(
  caller: Caller,
  provider: string,
  url: string,
  auth: Record<string, string>,
  opts: { timeoutMs?: number } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await outbound(caller, url, {
      headers: { accept: "application/json", ...auth },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
    });
  } catch (err) {
    throw new ProviderError(
      provider,
      0,
      `${provider} could not be reached: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const text = await res.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    // Not JSON: the text goes into the error message.
  }
  if (!res.ok)
    throw new ProviderError(provider, res.status, refusalMessage(provider, res.status, json, text), providerCode(json));
  return json as T;
}

/** A provider's failure while settings are checked, in its own words: no credit, a refused key, or another failure. */
export function providerFailure(err: unknown): unknown {
  if (!(err instanceof ProviderError)) return err;
  const key = err.unauthorized && !err.noCredit;
  const code = err.noCredit ? "integration_no_credit" : key ? "integration_key_invalid" : "integration_provider";
  const said = `${err.provider}${key ? " did not accept this key" : ""}: ${err.message}`;
  return new AuthError(err.noCredit ? 402 : key ? 400 : 502, code, said);
}

/**
 * An own server's address (the portal's checkServerEndpoint for "llm"): public https only in
 * production, no login, query or fragment. Development and tests may use local http servers.
 */
export async function checkServerEndpoint(raw: string, production: boolean): Promise<string> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AuthError(400, "llm_endpoint_invalid", "the address isn't a valid URL");
  }
  if (url.username || url.password || url.search || url.hash)
    throw new AuthError(400, "llm_endpoint_invalid", "give the server's address only (no login, query or fragment)");
  if (url.protocol !== "https:" && !(!production && url.protocol === "http:"))
    throw new AuthError(400, "llm_endpoint_insecure", "the address must start with https://");
  if (production) {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const addresses = isIP(host)
      ? [host]
      : (
          await lookup(host, { all: true }).catch(
            debugIgnored("ai.endpoint-lookup", "a name that can't be resolved is refused as unreachable", []),
          )
        ).map((a) => a.address);
    if (!addresses.length)
      throw new AuthError(400, "llm_endpoint_unreachable", "the server's name could not be resolved");
    if (addresses.some(isPrivateAddress))
      throw new AuthError(400, "llm_endpoint_private", "the server must be reachable on the internet");
  }
  return normalEndpoint(url.href)!;
}

/**
 * An own server's address as checkServerEndpoint stores it (no trailing slash), or the text itself
 * when it isn't a URL: for comparing an address saved before (e.g. moved from the site's settings
 * file with its slash) with one entered now.
 */
export function normalEndpoint(raw: string | null): string | null {
  if (raw === null) return null;
  try {
    const url = new URL(raw);
    return url.origin + url.pathname.replace(/\/$/, "");
  } catch {
    return raw;
  }
}

/** Start and end of a key, for recognising it without showing it (the portal's keyHint). */
export const keyHint = (key: string) => (key.length > 12 ? `${key.slice(0, 6)}…${key.slice(-4)}` : "…");

/** An OpenAI-compatible API base: /v1 added when it isn't given. */
export const v1 = (url: string) => {
  const base = url.replace(/\/$/, "");
  return base.endsWith("/v1") ? base : `${base}/v1`;
};
export const bearer = (apiKey: string | null | undefined): Record<string, string> =>
  apiKey ? { authorization: `Bearer ${apiKey}` } : {};

/** Where a vendor's OpenAI-style embeddings and audio are when the provider names no address (the portal's EMBEDDINGS_BASE). */
export const vendorBase = (urls: AiUrls, vendor: AiVendor): string | undefined =>
  vendor === "openai" ? urls.openaiUrl : vendor === "mistral" ? urls.mistralUrl : undefined;
/** Where a provider's embeddings and audio are: its own address, else the vendor's (the portal's serverBase). */
export const serverBase = (urls: AiUrls, c: { vendor: AiVendor; endpoint: string | null }): string =>
  c.endpoint ?? vendorBase(urls, c.vendor) ?? urls.openaiUrl;
export const nameOf = (urls: AiUrls, c: { vendor: AiVendor; endpoint: string | null }) =>
  c.vendor === "compatible" ? new URL(serverBase(urls, c)).host : VENDOR_NAMES[c.vendor];

/** A failed answer as an error naming the provider and status (the portal's sse.ts providerError). */
export async function answerError(provider: string, res: Response): Promise<Error> {
  const body = await res.text().catch(unreadBody("ai.provider", ""));
  let message = body.slice(0, 500);
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
    message = (typeof parsed.error === "string" ? parsed.error : parsed.error?.message) ?? parsed.message ?? message;
  } catch {
    // Not JSON: its start is the message.
  }
  return Object.assign(new Error(`${provider} request failed (${res.status}): ${message}`), { status: res.status });
}
