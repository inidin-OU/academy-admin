import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

const RANGES: Record<string, [string, number, "ipv4" | "ipv6"][]> = {
  loopback: [
    ["127.0.0.0", 8, "ipv4"],
    ["::1", 128, "ipv6"],
  ],
  linklocal: [
    ["169.254.0.0", 16, "ipv4"],
    ["fe80::", 10, "ipv6"],
  ],
  uniquelocal: [
    ["10.0.0.0", 8, "ipv4"],
    ["172.16.0.0", 12, "ipv4"],
    ["192.168.0.0", 16, "ipv4"],
    ["fc00::", 7, "ipv6"],
  ],
};

/** An IPv4 address as IPv6 (::ffff:10.0.0.2) counts as the IPv4 address. */
const plain = (address: string) => (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(address) ? address.slice(7) : address);

/**
 * TRUST_PROXY for Fastify: as before a list of addresses, ranges and keywords (Fastify reads it
 * itself), or, once the list names hosts, a function that trusts the listed addresses and ranges and
 * exactly the addresses the host names resolve to now (looked up every `refreshMs`). With Docker the
 * API trusts only its one proxy container, by its service name, and not every container on the
 * networks it shares (the portal's among them): a container that sends X-Forwarded-For itself is
 * taken at its own address.
 */
export async function trustProxyOf(
  setting: string,
  refreshMs = 10_000,
): Promise<{ trust: string | ((address: string, hop: number) => boolean); stop: () => void }> {
  const entries = setting
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);
  const hosts = entries.filter((e) => !RANGES[e] && !isIP(e.split("/")[0]!) && /^[a-z0-9][a-z0-9.-]*$/i.test(e));
  if (!hosts.length) return { trust: setting, stop: () => {} };
  const list = new BlockList();
  for (const e of entries) {
    if (hosts.includes(e)) continue;
    if (RANGES[e]) for (const [net, prefix, type] of RANGES[e]) list.addSubnet(net, prefix, type);
    else if (e.includes("/")) {
      const [net, prefix] = e.split("/");
      const type = isIP(net!) === 6 ? "ipv6" : "ipv4";
      list.addSubnet(net!, Number(prefix), type);
    } else list.addAddress(plain(e), isIP(plain(e)) === 6 ? "ipv6" : "ipv4");
  }
  let resolved = new Set<string>();
  const refresh = async () => {
    const next = new Set<string>();
    for (const host of hosts) {
      try {
        for (const a of await lookup(host, { all: true })) next.add(plain(a.address));
      } catch {
        // Not resolvable now (the proxy container restarting): trusted again once it is.
      }
    }
    resolved = next;
  };
  await refresh();
  const timer = setInterval(() => void refresh(), refreshMs);
  timer.unref();
  return {
    trust: (address: string) => {
      const a = plain(address);
      const type = isIP(a);
      if (!type) return false;
      return resolved.has(a) || list.check(a, type === 6 ? "ipv6" : "ipv4");
    },
    stop: () => clearInterval(timer),
  };
}
