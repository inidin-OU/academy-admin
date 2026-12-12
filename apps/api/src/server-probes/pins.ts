/**
 * The host probes' pins (ADR 0001; by key since ADR 0031, post-quantum stage 2). A probe's certificate lives a year and
 * is renewed before it runs out, so the console pins its public key (SHA-256 of the SubjectPublicKeyInfo), not the
 * certificate: a renewal with the same key changes nothing here. A probe that takes a new key (another key type: ML-DSA
 * in stage 3) announces it first through its update helper, authenticated by the key pinned now (next_key_sha256);
 * the console takes it as the pin once the probe shows it. A pin of before (the certificate's SHA-256 only) takes the
 * key of that certificate at the next read.
 */
import { createHash, X509Certificate } from "node:crypto";
import type { Db } from "../db.js";

/** What a probe showed: its certificate's SHA-256 (as Node writes it, AA:BB:…) and its key's (hex). */
export interface PeerId {
  cert: string;
  key: string;
}

/** The pin kept for an address. */
export interface ProbePin {
  certSha256: string;
  keySha256: string | null;
  nextKeySha256: string | null;
}

/** The SHA-256 of a certificate's public key (SubjectPublicKeyInfo, DER), hex: what the console pins. */
export function keySha256(cert: X509Certificate): string {
  return createHash("sha256")
    .update(cert.publicKey.export({ type: "spki", format: "der" }))
    .digest("hex");
}

/** A certificate as the console pins it: its SHA-256 and its key's. */
export function peerId(cert: X509Certificate): PeerId {
  return { cert: cert.fingerprint256, key: keySha256(cert) };
}

/** The pin of an address, if there is one. */
export async function probePin(db: Db, address: string): Promise<ProbePin | undefined> {
  const [pin] = await db.admin<ProbePin[]>`
    select cert_sha256, key_sha256, next_key_sha256 from admin.server_probe_pins where address = ${address}`;
  return pin;
}

/** Whether a probe counts: its key is the pinned one or the announced next one; a pin of before counts by its certificate. */
export function pinMatches(pin: ProbePin, peer: PeerId): boolean {
  return (
    peer.key === pin.keySha256 || peer.key === pin.nextKeySha256 || (!pin.keySha256 && peer.cert === pin.certSha256)
  );
}

/**
 * After a probe counted: the pin follows what it showed. A pin of before takes the key; a renewed certificate replaces
 * the one named; the announced next key, once shown, becomes the pin.
 */
export async function settlePin(db: Db, address: string, pin: ProbePin, peer: PeerId): Promise<void> {
  if (peer.key === pin.keySha256 && peer.cert === pin.certSha256) return;
  await db.admin`
    update admin.server_probe_pins set key_sha256 = ${peer.key}, cert_sha256 = ${peer.cert},
      next_key_sha256 = case when next_key_sha256 = ${peer.key} then null else next_key_sha256 end
    where address = ${address}`;
}

/** First contact: pins the certificate and its key. True when the pin kept is this one (another read may be first). */
export async function pinFirst(db: Db, address: string, peer: PeerId): Promise<boolean> {
  await db.admin`
    insert into admin.server_probe_pins (address, cert_sha256, key_sha256) values (${address}, ${peer.cert}, ${peer.key})
    on conflict (address) do nothing`;
  const kept = await probePin(db, address);
  return !!kept && pinMatches(kept, peer);
}

/**
 * A probe's next key, announced by its helper over the channel the current pin authenticates (ADR 0031): one
 * certificate for the server's address. Returns why it is refused, or null once it is kept.
 */
export async function announceNextKey(db: Db, address: string, pem: string): Promise<string | null> {
  const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
  if (blocks.length !== 1 || /PRIVATE KEY/.test(pem)) return "one certificate, without a key";
  let cert: X509Certificate;
  try {
    cert = new X509Certificate(blocks[0]!);
  } catch {
    return "not a certificate";
  }
  if (cert.checkIP(address) === undefined) return `not a certificate for ${address}`;
  if (new Date(cert.validTo).getTime() < Date.now() + 30 * 86_400_000) return "it runs out within 30 days";
  await db.admin`update admin.server_probe_pins set next_key_sha256 = ${keySha256(cert)} where address = ${address}`;
  return null;
}
