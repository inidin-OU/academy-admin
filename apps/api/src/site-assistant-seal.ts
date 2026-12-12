/**
 * Sealing a provider key to the website (the site's docs/assistant.md, "A sealed key"; ADR 0030): with the
 * site's ML-KEM-768 key the post-quantum hybrid v2 (X25519 and ML-KEM-768 with fresh values, HKDF-SHA256 over
 * both secrets, AES-256-GCM); without it, until the site's deploy made that key, v1 (X25519 only). Both are
 * bound to the connection's name, vendor and address.
 */
import {
  createCipheriv,
  createHash,
  createPublicKey,
  diffieHellman,
  encapsulate,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";

const INFO_V1 = "Academy-site assistant key v1";
const INFO_V2 = "Academy-site assistant key v2";
/** What a sealed key is bound to: a row with another name, vendor or address doesn't open. */
export const sealedFor = (name: string, vendor: string, url: string | null) =>
  Buffer.from(`${name}\n${vendor}\n${url ?? ""}`, "utf8");
/** The site's X25519 public key from its raw base64url form. */
export const publicFromRaw = (x: string): KeyObject =>
  createPublicKey({ key: { kty: "OKP", crv: "X25519", x }, format: "jwk" });
/** The site's ML-KEM-768 public key from its raw base64url form (1184 bytes). */
export const kemFromRaw = (kem: string): KeyObject =>
  createPublicKey({ key: Buffer.from(kem, "base64url"), format: "raw-public", asymmetricKeyType: "ml-kem-768" });
/**
 * A public key's fingerprint: the first 16 hex digits of its SHA-256; with the ML-KEM key, of both raw keys one
 * after the other (the X25519 key first), as the site writes it.
 */
export const fingerprintOf = (x: string, kem: string | null = null) =>
  createHash("sha256")
    .update(Buffer.concat([Buffer.from(x, "base64url"), Buffer.from(kem ?? "", "base64url")]))
    .digest("hex")
    .slice(0, 16);

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");

/** AES-256-GCM with the binding as additional data: iv, tag and ciphertext in base64url. */
function encrypt(key: Buffer, plain: string, bound: Buffer): string[] {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(bound);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [b64(iv), b64(cipher.getAuthTag()), b64(body)];
}

/** The site's public keys: X25519 always, ML-KEM-768 once the site's deploy made it. */
export interface SitePublic {
  x: string;
  kem: string | null;
}

/**
 * `v2.<epk>.<kem ciphertext>.<iv>.<tag>.<ciphertext>` with the site's ML-KEM key: the key is HKDF-SHA256 over the
 * ML-KEM secret and the X25519 secret (in that order), salted with epk ‖ the site's X25519 key ‖ the KEM
 * ciphertext. `v1.<epk>.<iv>.<tag>.<ciphertext>` (X25519 only) while the site has no ML-KEM key.
 */
export function sealKey(site: SitePublic, plain: string, bound: Buffer): string {
  const pair = generateKeyPairSync("x25519");
  const epk = pair.publicKey.export({ format: "jwk" }).x as string;
  const ecdh = diffieHellman({ privateKey: pair.privateKey, publicKey: publicFromRaw(site.x) });
  const raw = Buffer.concat([Buffer.from(epk, "base64url"), Buffer.from(site.x, "base64url")]);
  if (!site.kem) {
    const key = Buffer.from(hkdfSync("sha256", ecdh, raw, INFO_V1, 32));
    return ["v1", epk, ...encrypt(key, plain, bound)].join(".");
  }
  const { sharedKey, ciphertext } = encapsulate(kemFromRaw(site.kem));
  const salt = Buffer.concat([raw, ciphertext]);
  const key = Buffer.from(hkdfSync("sha256", Buffer.concat([sharedKey, ecdh]), salt, INFO_V2, 32));
  return ["v2", epk, b64(ciphertext), ...encrypt(key, plain, bound)].join(".");
}
