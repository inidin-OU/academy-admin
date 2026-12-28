/**
 * The checks on what the platform's admins enter for Content Credentials: the addresses the portal will
 * call, the certificate chain and the access to the key service. Security checks, kept apart from the routes.
 */
import { createPrivateKey, X509Certificate } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { AuthError } from "../auth.js";
import { isPrivateAddress } from "../ai-providers.js";
import { debugIgnored } from "../ignored.js";

const PEM_CERT = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;
/** What C2PA accepts as the signer's extended key usage (C2PA 2.x, trust model). */
const C2PA_EKUS = new Map([
  ["1.3.6.1.4.1.62558.2.1", "C2PA claim signing"],
  ["1.3.6.1.5.5.7.3.36", "document signing"],
  ["1.3.6.1.5.5.7.3.4", "email protection"],
  ["1.3.6.1.5.5.7.3.8", "time stamping"],
  ["1.3.6.1.5.5.7.3.9", "OCSP signing"],
]);

/** A refusal of what was entered, with the reason in plain words. */
export const bad = (message: string) => new AuthError(400, "credentials_invalid", message);

/**
 * An address the portal will call: https, and no address of the server's own network: not as a
 * name of it (localhost, .local, .internal, also with the closing dot), not as an address (also
 * IPv4 in IPv6, shared and benchmark ranges, multicast), and not as a name that resolves to one now
 * A name that doesn't resolve here is taken; the portal checks
 * again when it connects.
 */
export async function outbound(value: string, what: string, plainHttp = false): Promise<string> {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw bad(`${what}: not an address`);
  }
  if (url.protocol !== "https:" && !(plainHttp && url.protocol === "http:"))
    throw bad(`${what}: the address starts with https://${plainHttp ? " (or http://)" : ""}`);
  if (url.username || url.password) throw bad(`${what}: no user name or password in the address`);
  const host = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  const own = () => bad(`${what}: an address of the public internet, not of this server's own network`);
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  )
    throw own();
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw own();
  } else {
    const addresses = (
      await lookup(host, { all: true }).catch(
        debugIgnored("content-credentials.lookup", "a name that can't be resolved can't be called either", []),
      )
    ).map((a) => a.address);
    if (addresses.some(isPrivateAddress)) throw own();
  }
  return url.toString().replace(/\/$/, "");
}

/** A certificate chain as checkChain gives it back: tidied, with its signer and when it runs out. */
export interface CheckedChain {
  chain: string;
  subject: string;
  issuer: string;
  notAfter: Date;
}

/**
 * Checks a certificate chain as C2PA wants it (signer first, each issued by the next, the signer no
 * CA and not self-signed, valid now, an extended key usage C2PA accepts) and gives it back tidied.
 * Whether it is for the key in the key service only the portal can tell; it says so when it loads it.
 */
export function checkChain(certChain: string, now = new Date()): CheckedChain {
  const blocks = certChain.match(PEM_CERT) ?? [];
  if (!blocks.length) throw bad("the chain holds no certificate (PEM, -----BEGIN CERTIFICATE-----)");
  if (blocks.length > 5) throw bad("at most 5 certificates: the signer and its intermediates, not the root");
  let certs: X509Certificate[];
  try {
    certs = blocks.map((b) => new X509Certificate(b));
  } catch {
    throw bad("a certificate in the chain can't be read");
  }
  const signer = certs[0]!;
  if (signer.ca) throw bad("the first certificate is a CA: put the signing certificate first");
  if (signer.subject === signer.issuer && signer.checkIssued(signer))
    throw bad("the signing certificate is self-signed: C2PA needs one issued by a CA");
  for (let i = 0; i + 1 < certs.length; i++) {
    if (!certs[i]!.checkIssued(certs[i + 1]!) || !certs[i]!.verify(certs[i + 1]!.publicKey))
      throw bad(`certificate ${i + 1} was not issued by certificate ${i + 2}: put them in order, signer first`);
  }
  const from = new Date(signer.validFrom),
    to = new Date(signer.validTo);
  // zone: utc – a certificate's validity is stated in UTC, as the certificate holds it
  if (from > now) throw bad(`the signing certificate is valid only from ${from.toISOString().slice(0, 10)}`);
  if (to <= now) throw bad(`the signing certificate expired on ${to.toISOString().slice(0, 10)}`);
  const ekus = signer.keyUsage ?? [];
  if (!ekus.some((e) => C2PA_EKUS.has(e)) || ekus.includes("2.5.29.37.0")) {
    throw bad(
      `the signing certificate's extended key usage must include one C2PA accepts (${[...C2PA_EKUS.values()].slice(0, 3).join(", ")}) and not "any"`,
    );
  }
  return {
    chain: certs.map((c) => c.toString().trim()).join("\n") + "\n",
    subject: signer.subject.replace(/\n/g, ", "),
    issuer: signer.issuer.replace(/\n/g, ", "),
    notAfter: to,
  };
}

/** The access certificate to the key service and, where given, its key: read, and the two belong together. */
export function checkAccess(clientCert: string, clientKey: string | undefined): { cert: string; key: string | null } {
  const block = clientCert.match(PEM_CERT)?.[0];
  if (!block) throw bad("the access certificate holds no certificate (PEM, -----BEGIN CERTIFICATE-----)");
  let cert: X509Certificate;
  try {
    cert = new X509Certificate(block);
  } catch {
    throw bad("the access certificate can't be read");
  }
  // zone: utc – a certificate's validity is stated in UTC, as the certificate holds it
  if (new Date(cert.validTo) <= new Date())
    throw bad(`the access certificate expired on ${new Date(cert.validTo).toISOString().slice(0, 10)}`);
  if (clientKey === undefined) return { cert: cert.toString().trim() + "\n", key: null };
  let key;
  try {
    key = createPrivateKey(clientKey);
  } catch {
    throw bad("the access key can't be read (PEM, unencrypted)");
  }
  if (!cert.checkPrivateKey(key)) throw bad("the access key doesn't belong to the access certificate");
  return { cert: cert.toString().trim() + "\n", key: key.export({ type: "pkcs8", format: "pem" }).toString() };
}
