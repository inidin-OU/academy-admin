/**
 * The post-quantum overview's register (ADR 0035): which endpoints the hourly check tries, which peers are our own,
 * the known third parties, and the paths that are no TLS 1.3 handshake the console can try (media, TURN, outgoing
 * mail, SSH), each with a fixed status and reason.
 */
import { isIP } from "node:net";
import type { Config } from "./config.js";
import { parseTlsTargets } from "./fleet-export.js";

/** What a check target is: a public edge, the console's own host, its update port, or a third party. */
export type CheckKind = "edge" | "console" | "update_listener" | "third_party";
/** An endpoint the hourly check tries: "host:port" is its key in admin.tls_checks. */
export interface CheckTarget {
  target: string;
  host: string;
  port: number;
  kind: CheckKind;
}

/** At most this many third parties are tried per hour: a long list of seen hosts mustn't make the check run long. */
export const MAX_THIRD_PARTIES = 100;

/**
 * Third parties the console and the portal always may reach, whether a handshake with them was seen yet or not:
 * Microsoft's sign-in and Graph (organisation sign-in, mailboxes, SharePoint through Graph), the European
 * Bioinformatics Institute's services, ElevenLabs. The rest come from the console's settings (AI, DeepL, Termly,
 * search, payments, prices) and the platform's OVHcloud KMS endpoint; SharePoint sites and Azure AI resources
 * have a host per organisation and show up once a handshake with them was seen.
 */
export const KNOWN_THIRD_PARTIES = [
  "login.microsoftonline.com",
  "graph.microsoft.com",
  "www.ebi.ac.uk",
  "api.elevenlabs.io",
  "api.deepl.com",
  "api-free.deepl.com",
] as const;

/** The host of an address (https://…, wss://…, host:port, or a bare host), or null for an empty or unreadable one. */
export function hostOf(address: string | null | undefined): string | null {
  if (!address) return null;
  try {
    return new URL(address.includes("://") ? address : `https://${address}`).hostname.replace(/^\[|\]$/g, "") || null;
  } catch {
    return null;
  }
}

/** True for a loopback, private, link-local or unique-local address, and for localhost. */
export function isPrivate(host: string): boolean {
  const h = host.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (isIP(h) === 4) {
    const [a = 0, b = 0] = h.split(".").map(Number);
    return (
      a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
    );
  }
  if (isIP(h) === 6) return h === "::1" || /^f[cd]/.test(h) || /^fe[89ab]/.test(h);
  return false;
}

/**
 * Our own host names: the console's, the portal API's and every edge the fleet export watches, and the domain the
 * console's host lies in (admin.academy.example.com → academy.example.com and every host below it).
 */
export function ownHosts(config: Pick<Config, "origin" | "portalApiUrl" | "fleetExport">): {
  names: Set<string>;
  domain: string | null;
} {
  const names = new Set<string>();
  const consoleHost = hostOf(config.origin);
  for (const h of [consoleHost, hostOf(config.portalApiUrl), ...edges(config).map((e) => e.host)])
    if (h) names.add(h.toLowerCase());
  const parts =
    consoleHost && !isIP(consoleHost) && !isPrivate(consoleHost) ? consoleHost.toLowerCase().split(".") : [];
  return { names, domain: parts.length > 2 ? parts.slice(1).join(".") : null };
}

/** Whether a peer is ours: a private address or one of our host names (ownHosts). */
export function isOwn(host: string, own: ReturnType<typeof ownHosts>): boolean {
  const h = host.toLowerCase();
  return (
    isPrivate(h) || own.names.has(h) || (own.domain !== null && (h === own.domain || h.endsWith(`.${own.domain}`)))
  );
}

/** The public edges the fleet export watches (FLEET_EXPORTER_TLS); an unreadable list gives none here. */
function edges(config: Pick<Config, "fleetExport">): { role: string; host: string; port: number }[] {
  try {
    return parseTlsTargets(config.fleetExport.tls);
  } catch {
    return [];
  }
}

/** The third parties of the console's settings: AI vendors, DeepL, Termly, search, payments and price lists. */
function configuredThirdParties(config: Pick<Config, "ai" | "termlyUrl" | "search" | "payments" | "prices">): string[] {
  return [
    config.ai.anthropicUrl,
    config.ai.openaiUrl,
    config.ai.mistralUrl,
    config.ai.geminiUrl,
    config.ai.deeplUrl,
    config.termlyUrl,
    config.search.mojeekUrl,
    config.search.braveUrl,
    config.payments.stripeUrl,
    config.payments.mollieUrl,
    config.prices.openrouter,
    config.prices.litellm,
    config.prices.ecb,
  ]
    .map(hostOf)
    .filter((h): h is string => h !== null);
}

/** The targets of one hourly check: our edges, the console's host, its update port, and the third parties. */
export function checkTargets(
  config: Config,
  seenThirdParties: string[],
  extraThirdParties: string[] = [],
): CheckTarget[] {
  const out = new Map<string, CheckTarget>();
  const add = (host: string, port: number, kind: CheckKind) => {
    const target = `${host.toLowerCase()}:${port}`;
    if (!out.has(target)) out.set(target, { target, host: host.toLowerCase(), port, kind });
  };
  for (const e of edges(config)) add(e.host, e.port, "edge");
  const consoleHost = hostOf(config.origin);
  if (consoleHost && !isPrivate(consoleHost)) add(consoleHost, Number(new URL(config.origin).port) || 443, "console");
  const listen = /^(.+):(\d{2,5})$/.exec(config.hostProbes.updateListen ?? "");
  if (listen) add(listen[1]!.replace(/^\[|\]$/g, ""), Number(listen[2]), "update_listener");
  const own = ownHosts(config);
  const third = [...KNOWN_THIRD_PARTIES, ...configuredThirdParties(config), ...extraThirdParties, ...seenThirdParties]
    .map((h) => h.toLowerCase())
    .filter((h) => !isOwn(h, own) && !isIP(h));
  for (const h of [...new Set(third)].slice(0, MAX_THIRD_PARTIES)) add(h, 443, "third_party");
  return [...out.values()];
}
