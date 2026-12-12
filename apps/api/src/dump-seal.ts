// The console's seal for the dumps it takes itself: the one before each of its migrations (deploy/update/build-tools.sh)
// and, where no portal is installed, the maintenance backup's (deploy/maintenance.sh). The key is the console's own,
// CONSOLE_KMS_KEY (the portal's ADR 0442), so a console installed without a portal never leaves a dump unsealed.
// AES-256-GCM in segments, so a dump of any size streams through without being held in memory.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { Transform, type TransformCallback } from "node:stream";

/*
 * The format:
 *
 *   0  "ACD1"         4  salt (32 random bytes)                     the header, 36 bytes
 *   then segments:    1  last (0 or 1)   4  n (big-endian)   n bytes of ciphertext   16 bytes GCM tag
 *
 * Each dump has a key of its own: HKDF-SHA-256 of CONSOLE_KMS_KEY with the salt. A segment holds at most 64 KiB; its
 * nonce is 7 zero bytes, the segment's index (4 bytes, big-endian) and the last flag, and the header is its additional
 * data. So a segment moved, a flag changed, another header or a dump cut short after any segment fails to open.
 */

/** The first four bytes of a dump the console sealed (the portal's sealed files start with AEF1). */
export const CONSOLE_DUMP_MAGIC = Buffer.from("ACD1");
const SALT_BYTES = 32;
const HEADER_BYTES = CONSOLE_DUMP_MAGIC.length + SALT_BYTES;
const SEGMENT_BYTES = 64 * 1024;
const TAG_BYTES = 16;
const PREFIX_BYTES = 5;
const INFO = Buffer.from("academy console dump v1");

/** The console's key from its setting (base64 of 32 bytes); throws with what is wrong when it can't be used. */
export function consoleDumpKey(value: string | undefined): Buffer {
  if (!value) throw new Error("CONSOLE_KMS_KEY is not set");
  const key = Buffer.from(value, "base64");
  if (key.length !== 32) throw new Error("CONSOLE_KMS_KEY must be base64 of 32 bytes");
  return key;
}

/** The dump's own key from the console's key and the header's salt. */
function dumpKey(key: Buffer, salt: Buffer): Buffer {
  return Buffer.from(hkdfSync("sha256", key, salt, INFO, 32));
}

/** The nonce of segment `index`, the last flag in its final byte. */
function nonce(index: number, last: boolean): Buffer {
  const n = Buffer.alloc(12);
  n.writeUInt32BE(index, 7);
  n[11] = last ? 1 : 0;
  return n;
}

/** Seals what is written into it: the header first, then the segments, the last one flagged (empty for empty input). */
export class DumpSealer extends Transform {
  private readonly header: Buffer;
  private readonly key: Buffer;
  private pending = Buffer.alloc(0);
  private index = 0;
  private started = false;

  constructor(consoleKey: Buffer) {
    super();
    const salt = randomBytes(SALT_BYTES);
    this.header = Buffer.concat([CONSOLE_DUMP_MAGIC, salt]);
    this.key = dumpKey(consoleKey, salt);
  }

  /** One segment out: its flag, length, ciphertext and tag. */
  private segment(plain: Buffer, last: boolean) {
    if (!this.started) {
      this.push(this.header);
      this.started = true;
    }
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce(this.index++, last));
    cipher.setAAD(this.header);
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    const prefix = Buffer.alloc(PREFIX_BYTES);
    prefix[0] = last ? 1 : 0;
    prefix.writeUInt32BE(body.length, 1);
    this.push(Buffer.concat([prefix, body, cipher.getAuthTag()]));
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback) {
    this.pending = Buffer.concat([this.pending, chunk]);
    // A full segment goes only once more follows it: the one that ends the input carries the last flag.
    while (this.pending.length > SEGMENT_BYTES) {
      this.segment(this.pending.subarray(0, SEGMENT_BYTES), false);
      this.pending = this.pending.subarray(SEGMENT_BYTES);
    }
    done();
  }

  override _flush(done: TransformCallback) {
    this.segment(this.pending, true);
    done();
  }
}

/** Opens a dump DumpSealer wrote; fails on another header, a segment that doesn't open, a cut or anything after the last. */
export class DumpOpener extends Transform {
  private readonly consoleKey: Buffer;
  /** The header and the dump's key, once the header has arrived. */
  private opened: { header: Buffer; key: Buffer } | null = null;
  private pending = Buffer.alloc(0);
  private index = 0;
  private ended = false;

  constructor(consoleKey: Buffer) {
    super();
    this.consoleKey = consoleKey;
  }

  /** The header and the dump's key once the header is all there; null while it isn't. */
  private readHeader(): { header: Buffer; key: Buffer } | null {
    if (this.opened) return this.opened;
    if (this.pending.length < HEADER_BYTES) return null;
    const header = Buffer.from(this.pending.subarray(0, HEADER_BYTES));
    if (!header.subarray(0, 4).equals(CONSOLE_DUMP_MAGIC)) throw new Error("not a dump the console sealed (no ACD1)");
    this.opened = { header, key: dumpKey(this.consoleKey, header.subarray(4)) };
    this.pending = this.pending.subarray(HEADER_BYTES);
    return this.opened;
  }

  /** Every whole segment in what has arrived, opened and pushed. */
  private readSegments({ header, key }: { header: Buffer; key: Buffer }) {
    while (this.pending.length >= PREFIX_BYTES) {
      if (this.ended) throw new Error("the sealed dump goes on after its last segment");
      const flag = this.pending.readUInt8(0);
      const last = flag === 1;
      const size = this.pending.readUInt32BE(1);
      if (flag > 1 || size > SEGMENT_BYTES) throw new Error("the sealed dump is damaged");
      if (this.pending.length < PREFIX_BYTES + size + TAG_BYTES) return;
      const body = this.pending.subarray(PREFIX_BYTES, PREFIX_BYTES + size);
      const tag = this.pending.subarray(PREFIX_BYTES + size, PREFIX_BYTES + size + TAG_BYTES);
      const decipher = createDecipheriv("aes-256-gcm", key, nonce(this.index++, last), {
        authTagLength: TAG_BYTES,
      });
      decipher.setAAD(header);
      decipher.setAuthTag(tag);
      let plain: Buffer;
      try {
        plain = Buffer.concat([decipher.update(body), decipher.final()]);
      } catch {
        throw new Error("the sealed dump doesn't open with this key (another console's key, or damaged)");
      }
      this.push(plain);
      this.pending = this.pending.subarray(PREFIX_BYTES + size + TAG_BYTES);
      this.ended = last;
    }
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback) {
    this.pending = Buffer.concat([this.pending, chunk]);
    try {
      const opened = this.readHeader();
      if (opened) this.readSegments(opened);
      done();
    } catch (err) {
      done(err as Error);
    }
  }

  override _flush(done: TransformCallback) {
    if (!this.ended || this.pending.length) done(new Error("the sealed dump is cut short or damaged"));
    else done();
  }
}
