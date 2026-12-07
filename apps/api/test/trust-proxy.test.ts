// Covers “whose X-Forwarded-For the API takes”, including the case “leaves addresses, ranges and keywords to Fastify”.
import { describe, expect, it } from "vitest";
import { trustProxyOf } from "../src/trust-proxy.js";

describe("whose X-Forwarded-For the API takes", () => {
  it("leaves addresses, ranges and keywords to Fastify", async () => {
    const { trust, stop } = await trustProxyOf("127.0.0.1");
    expect(trust).toBe("127.0.0.1");
    stop();
  });

  it("trusts a proxy by its name, at the address it has now, and nobody beside it on the network", async () => {
    const { trust, stop } = await trustProxyOf("localhost, 192.0.2.0/30");
    try {
      if (typeof trust !== "function") throw new Error("a host name makes a function");
      // localhost is 127.0.0.1, ::1 or both, depending on the system; an IPv4 address in IPv6 counts as itself.
      expect(trust("127.0.0.1", 0) || trust("::1", 0)).toBe(true);
      expect(trust("::ffff:127.0.0.1", 0)).toBe(trust("127.0.0.1", 0));
      expect(trust("::ffff:192.0.2.1", 0)).toBe(true);
      expect(trust("192.0.2.2", 0)).toBe(true);
      // Another container on a shared network (the portal's), or a range not named.
      expect(trust("172.18.0.5", 0)).toBe(false);
      expect(trust("10.0.0.7", 0)).toBe(false);
      expect(trust("not an address", 0)).toBe(false);
    } finally {
      stop();
    }
  });
});
