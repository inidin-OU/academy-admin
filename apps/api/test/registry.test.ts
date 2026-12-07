/** What a registry says about a tag (ADR 0017), against a stand-in: manifests and the config only, never a layer. */
import { describe, expect, it } from "vitest";
import { parseRef, pinnedBases, tagNow, withDigest, type Fetcher } from "../src/registry.js";

const old = `sha256:${"a".repeat(64)}`;
const index = `sha256:${"b".repeat(64)}`;
const amd64 = `sha256:${"c".repeat(64)}`;
const config = `sha256:${"d".repeat(64)}`;

describe("an image reference", () => {
  it("names Docker Hub's official images under library/, others under their host", () => {
    expect(parseRef(`debian:trixie-slim@${old}`)).toEqual({
      host: "docker.io",
      repo: "library/debian",
      tag: "trixie-slim",
      digest: old,
    });
    expect(parseRef("pgvector/pgvector:0.8.7-pg17")).toMatchObject({ host: "docker.io", repo: "pgvector/pgvector" });
    expect(parseRef(`mcr.microsoft.com/playwright:v1.59.1-noble@${old}`)).toMatchObject({
      host: "mcr.microsoft.com",
      repo: "playwright",
      tag: "v1.59.1-noble",
    });
    expect(parseRef("${NODE_IMAGE}")).toBeNull();
    expect(parseRef("scratch")).toBeNull();
  });

  it("reads a Dockerfile's bases pinned by digest, and puts another digest in", () => {
    const dockerfile = `FROM debian:trixie-slim@${old}\nRUN true\nFROM --platform=linux/amd64 node:26@${old} AS b\nFROM b\n`;
    expect(pinnedBases(dockerfile)).toEqual([`debian:trixie-slim@${old}`, `node:26@${old}`]);
    expect(withDigest(`debian:trixie-slim@${old}`, index)).toBe(`debian:trixie-slim@${index}`);
  });
});

describe("a tag now", () => {
  const registry =
    (calls: string[]): Fetcher =>
    async (url, init) => {
      calls.push(url);
      const auth = new Headers(init?.headers).get("authorization");
      if (url === "https://registry-1.docker.io/v2/")
        return new Response("", {
          status: 401,
          headers: { "www-authenticate": 'Bearer realm="https://auth.docker.io/token",service="registry.docker.io"' },
        });
      if (url.startsWith("https://auth.docker.io/token")) return Response.json({ token: "t" });
      if (auth !== "Bearer t") return new Response("", { status: 401 });
      if (url.endsWith("/manifests/trixie-slim"))
        return Response.json(
          { manifests: [{ digest: amd64, platform: { os: "linux", architecture: "amd64" } }] },
          { headers: { "docker-content-digest": index } },
        );
      if (url.endsWith(`/manifests/${amd64}`)) return Response.json({ config: { digest: config } });
      if (url.endsWith(`/blobs/${config}`)) return Response.json({ created: "2026-11-20T10:00:00Z" });
      return new Response("", { status: 404 });
    };

  it("asks with an anonymous token: the index's digest, and when the linux/amd64 build was made", async () => {
    const calls: string[] = [];
    const ref = parseRef(`debian:trixie-slim@${old}`)!;
    expect(await tagNow(registry(calls), ref)).toEqual({ digest: index, builtAt: new Date("2026-11-20T10:00:00Z") });
    expect(calls.some((u) => u.includes("scope=repository%3Alibrary%2Fdebian%3Apull"))).toBe(true);
    // Only manifests and the config: no layer.
    expect(calls.filter((u) => u.includes("/blobs/"))).toEqual([
      `https://registry-1.docker.io/v2/library/debian/blobs/${config}`,
    ]);
  });

  it("asks no registry it doesn't know", async () => {
    const calls: string[] = [];
    expect(await tagNow(registry(calls), parseRef(`registry.example.com/x/y:1@${old}`)!)).toBeNull();
    expect(calls).toEqual([]);
  });
});
