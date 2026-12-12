/**
 * The console's sealed dumps (src/dump-seal.ts, src/dump-seal-cli.ts): a dump sealed with CONSOLE_KMS_KEY opens again
 * byte for byte, never with another key, and not when it was cut, changed or had something added; the CLI seals what
 * comes on stdin and refuses to write anything without the key.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { CONSOLE_DUMP_MAGIC, DumpOpener, DumpSealer } from "../src/dump-seal.js";

const apiDir = fileURLToPath(new URL("..", import.meta.url));
const key = randomBytes(32);
const otherKey = randomBytes(32);
const work = mkdtempSync(join(tmpdir(), "console-dump-seal-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** Everything a stream gives, in one buffer. */
async function drain(stream: Readable): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(part as Buffer);
  return Buffer.concat(parts);
}

/** `data` sealed with `k`, fed in pieces of `piece` bytes. */
async function seal(data: Buffer, k = key, piece = 10_000): Promise<Buffer> {
  const pieces: Buffer[] = [];
  for (let i = 0; i < data.length; i += piece) pieces.push(data.subarray(i, i + piece));
  return drain(Readable.from(pieces).pipe(new DumpSealer(k)));
}

/** `sealed` opened with `k`. */
async function open(sealed: Buffer, k = key): Promise<Buffer> {
  const pieces = [sealed.subarray(0, 7), sealed.subarray(7, 70_001), sealed.subarray(70_001)];
  return drain(Readable.from(pieces.filter((p) => p.length)).pipe(new DumpOpener(k)));
}

describe("sealing and opening a dump", () => {
  it.each([0, 1, 65_536, 65_537, 300_000])("gives back %i bytes as they were, none of them readable", async (size) => {
    const dump = randomBytes(size);
    const sealed = await seal(dump);
    expect(sealed.subarray(0, 4).equals(CONSOLE_DUMP_MAGIC)).toBe(true);
    expect(size >= 64 && sealed.includes(dump.subarray(0, 64))).toBe(false);
    expect((await open(sealed)).equals(dump)).toBe(true);
  });

  it("seals the same dump differently each time", async () => {
    const dump = Buffer.from("PGDMP the same rows");
    expect((await seal(dump)).equals(await seal(dump))).toBe(false);
  });

  it("doesn't open with another key", async () => {
    await expect(open(await seal(randomBytes(1000)), otherKey)).rejects.toThrow(/doesn't open with this key/);
  });

  it("doesn't open a dump cut short, changed, or with something after its end", async () => {
    const sealed = await seal(randomBytes(200_000));
    // Cut after a whole segment: what is left opens segment by segment, but the last one is missing.
    await expect(open(sealed.subarray(0, 36 + 5 + 65_536 + 16))).rejects.toThrow(/cut short/);
    await expect(open(sealed.subarray(0, sealed.length - 1))).rejects.toThrow(/cut short|damaged/);
    const changed = Buffer.from(sealed);
    changed[100] = changed[100]! ^ 1;
    await expect(open(changed)).rejects.toThrow(/doesn't open/);
    const salt = Buffer.from(sealed);
    salt[10] = salt[10]! ^ 1;
    await expect(open(salt)).rejects.toThrow(/doesn't open/);
    await expect(open(Buffer.concat([sealed, Buffer.from([0, 0, 0, 0, 0])]))).rejects.toThrow(/after its last/);
    await expect(open(Buffer.concat([Buffer.from("AEF1"), sealed.subarray(4)]))).rejects.toThrow(/no ACD1/);
  });
});

describe("dump-seal-cli", () => {
  /** The CLI from the sources, with CONSOLE_KMS_KEY set to `k` (or unset). */
  const cli = (args: string[], k: Buffer | null = key, input?: Buffer) => {
    const env = { ...process.env };
    delete env.CONSOLE_KMS_KEY;
    if (k) env.CONSOLE_KMS_KEY = k.toString("base64");
    return spawnSync(process.execPath, ["--import", "tsx", "src/dump-seal-cli.ts", ...args], {
      cwd: apiDir,
      env,
      input,
      maxBuffer: 16 * 1024 * 1024,
    });
  };

  it("seals stdin into a file and opens it again, to a file or to stdout", () => {
    const dump = randomBytes(150_000);
    const sealed = join(work, "admin-1.dump");
    const r = cli(["seal", sealed, "-"], key, dump);
    expect(r.status, r.stderr.toString()).toBe(0);
    expect(readFileSync(sealed).subarray(0, 4).toString()).toBe("ACD1");
    expect(readdirSync(work).filter((f) => f.includes(".part-"))).toEqual([]);
    const out = join(work, "admin-1.plain");
    expect(cli(["open", sealed, out]).status).toBe(0);
    expect(readFileSync(out).equals(dump)).toBe(true);
    const toStdout = cli(["open", sealed, "-"]);
    expect(toStdout.status).toBe(0);
    expect(toStdout.stdout.equals(dump)).toBe(true);
  });

  it("seals a plain file and deletes it", () => {
    const plain = join(work, "platform.dump.plain");
    writeFileSync(plain, "PGDMP platform");
    const sealed = join(work, "platform.dump");
    expect(cli(["seal", sealed, plain]).status).toBe(0);
    expect(existsSync(plain)).toBe(false);
    expect(readFileSync(sealed).subarray(0, 4).toString()).toBe("ACD1");
  });

  it("writes nothing without the key, and opens nothing with another", () => {
    const sealed = join(work, "admin-2.dump");
    const r = cli(["seal", sealed, "-"], null, Buffer.from("PGDMP"));
    expect(r.status).toBe(2);
    expect(r.stderr.toString()).toMatch(/CONSOLE_KMS_KEY is not set: no dump is written/);
    expect(existsSync(sealed)).toBe(false);
    expect(cli(["seal", sealed, "-"], key, Buffer.from("PGDMP")).status).toBe(0);
    const out = join(work, "admin-2.plain");
    const wrong = cli(["open", sealed, out], otherKey);
    expect(wrong.status).toBe(1);
    expect(existsSync(out)).toBe(false);
    expect(readdirSync(work).filter((f) => f.includes(".part-"))).toEqual([]);
  });
});
