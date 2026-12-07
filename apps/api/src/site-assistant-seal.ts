/**
 * Sealing a provider key to the website (the site's docs/assistant.md, "A sealed key"): X25519 with a fresh
 * pair, HKDF-SHA256 and AES-256-GCM, bound to the connection's name, vendor and address.
 */
import {
  createCipheriv,
  createHash,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";

const INFO = "Academy-site assistant key v1";
/** What a sealed key is bound to: a row with another name, vendor or address doesn't open. */
export const sealedFor = (name: string, vendor: string, url: string | null) =>
  Buffer.from(`${name}\n${vendor}\n${url ?? ""}`, "utf8");
/** The site's X25519 public key from its raw base64url form. */
export const publicFromRaw = (x: string): KeyObject =>
  createPublicKey({ key: { kty: "OKP", crv: "X25519", x }, format: "jwk" });
/** A public key's fingerprint: the first 16 hex digits of its SHA-256. */
export const fingerprintOf = (x: string) =>
  createHash("sha256").update(Buffer.from(x, "base64url")).digest("hex").slice(0, 16);

/**
 * `v1.<epk>.<iv>.<tag>.<ciphertext>`: X25519 with a fresh pair, HKDF-SHA256, AES-256-GCM with the binding as
 * additional data.
 */
export function sealKey(sitePublic: string, plain: string, bound: Buffer): string {
  const pair = generateKeyPairSync("x25519");
  const epk = pair.publicKey.export({ format: "jwk" }).x as string;
  const shared = diffieHellman({ privateKey: pair.privateKey, publicKey: publicFromRaw(sitePublic) });
  const salt = Buffer.concat([Buffer.from(epk, "base64url"), Buffer.from(sitePublic, "base64url")]);
  const key = Buffer.from(hkdfSync("sha256", shared, salt, INFO, 32));
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(bound);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [
    "v1",
    epk,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    body.toString("base64url"),
  ].join(".");
}
