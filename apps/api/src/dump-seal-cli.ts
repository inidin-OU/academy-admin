// The command line for the console's sealed dumps (src/dump-seal.ts): the dump before a migration and, where no
// portal is installed, the maintenance backup's dumps are sealed with the console's own key, never left as plain files.
import { createReadStream, createWriteStream } from "node:fs";
import { rename, rm } from "node:fs/promises";
import type { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { consoleDumpKey, DumpOpener, DumpSealer } from "./dump-seal.js";

/*
 * node --env-file=/etc/academy/keys/console-kms-key.env dist/dump-seal-cli.js …
 *
 *   seal <sealed file> <plain file | ->   the plain dump (or stdin: deploy/update/build-tools.sh pipes pg_dump straight
 *                                         in, so nothing unsealed reaches the disk) sealed into <sealed file>; a plain
 *                                         file is deleted afterwards
 *   open <sealed file> <out file | ->     a sealed dump opened into <out file> (root only) or to stdout, for pg_restore
 *
 * The output is written beside its place first and renamed once whole: a failure leaves nothing. Exit 1 when it fails,
 * 2 when CONSOLE_KMS_KEY isn't set: then nothing is written, rather than a dump left unsealed.
 */

/** Where the output goes: a file made root only and put in place once whole, or stdout. */
async function writeOut(source: Readable, transform: DumpSealer | DumpOpener, out: string) {
  if (out === "-") {
    await pipeline(source, transform, process.stdout as Writable);
    return;
  }
  const part = `${out}.part-${process.pid}`;
  try {
    await pipeline(source, transform, createWriteStream(part, { mode: 0o600 }));
    await rename(part, out);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
}

const [command, target, other] = process.argv.slice(2);
if (!["seal", "open"].includes(command ?? "") || !target || !other) {
  console.error("usage: dump-seal-cli.js seal <sealed file> <plain file | -> | open <sealed file> <out file | ->");
  process.exit(2);
}
let key: Buffer;
try {
  key = consoleDumpKey(process.env.CONSOLE_KMS_KEY);
} catch (err) {
  console.error(`!! ${(err as Error).message}: no dump is written (a console never leaves one unsealed)`);
  process.exit(2);
}
try {
  if (command === "seal") {
    await writeOut(other === "-" ? process.stdin : createReadStream(other), new DumpSealer(key), target);
    if (other !== "-") await rm(other, { force: true });
    console.error(`sealed with the console's key: ${target}`);
  } else {
    await writeOut(createReadStream(target), new DumpOpener(key), other);
    if (other !== "-") console.error(`opened: ${other}`);
  }
} catch (err) {
  console.error(`!! ${(err as Error).message}`);
  process.exit(1);
}
