/** The forms of the Content Credentials routes: the settings, the certificate chain and a certificate request. */
import { z } from "zod";

const Uuid = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "a UUID as the key service shows it");

/** The signing settings as the platform's admins send them: mode, key source, key service, time stamps. */
export const PutSettings = z
  .object({
    mode: z.enum(["test", "production", "off"]),
    keySource: z.enum(["server", "okms"]),
    /** OVHcloud's Key Management Service; needed with keySource "okms". The key is left out to keep the one that is set. */
    okms: z
      .object({
        endpoint: z.string().trim().min(10).max(300),
        okmsId: Uuid,
        keyId: Uuid,
        clientCert: z.string().trim().min(100).max(16_000),
        clientKey: z.string().trim().min(100).max(16_000).optional(),
      })
      .strict()
      .optional(),
    tsaUrl: z.string().trim().max(300).nullable(),
    /** "Name: value". undefined keeps what is set, null removes it. */
    tsaHeader: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9-]+:\s*\S.*$/, "a header as Name: value")
      .max(2000)
      .nullable()
      .optional(),
    compress: z.boolean(),
    /** Take files that arrive signed in as ingredients instead of passing them on (the portal's ADR 0385); off unless sent. */
    ingestSigned: z.boolean().default(false),
  })
  .strict();

/** The certificate chain a certification authority returned for the key in the key service. */
export const PutChain = z.object({ certChain: z.string().trim().min(100).max(32_000) }).strict();

/** The subject of a certificate request: plain ASCII, as the C2PA certificate policy asks of every name in a certificate. */
const Ascii = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[\x20-\x7e]+$/, "plain ASCII (no accents or umlauts): the C2PA certificate policy asks for it");
/** The subject for a certificate request the portal makes for the key in the key service. */
export const PostRequest = z
  .object({
    country: z
      .string()
      .trim()
      .regex(/^[A-Z]{2}$/, "two capital letters, e.g. EE"),
    organization: Ascii(64),
    commonName: Ascii(64),
    organizationalUnit: Ascii(64).optional(),
  })
  .strict();
