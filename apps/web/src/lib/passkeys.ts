import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { api, ApiError } from "./api";

/** The prompt the API hands out: an id for its challenge, and the options for the browser. */
interface Prompt {
  challengeId: string;
  options: Record<string, unknown>;
}

/** Whether this browser can use passkeys at all (it hides the passkey buttons otherwise). */
export const passkeysSupported = () => typeof window !== "undefined" && browserSupportsWebAuthn();

/**
 * The error code for what went wrong with a passkey: the API's own, the person closing the
 * browser's prompt, an authenticator already registered, or anything else.
 */
export function passkeyErrorCode(err: unknown): string {
  if (err instanceof ApiError) return err.code;
  const e = err as { name?: unknown; code?: unknown } | null;
  if (e?.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED" || e?.name === "InvalidStateError")
    return "passkey_exists";
  if (e?.code === "ERROR_CEREMONY_ABORTED" || e?.name === "NotAllowedError" || e?.name === "AbortError")
    return "passkey_cancelled";
  if (e?.code === "ERROR_INVALID_DOMAIN" || e?.name === "SecurityError") return "passkey_unsupported";
  return "passkey_failed";
}

/** Asks for a passkey (`optionsPath` with `body`), then sends the browser's answer to `verifyPath` with `extra`. */
export async function withPasskey<T>(
  optionsPath: string,
  body: object,
  verifyPath: string,
  extra: object = {},
): Promise<T> {
  const prompt = await api<Prompt>(optionsPath, body);
  const response = await startAuthentication({ optionsJSON: prompt.options as never });
  return api<T>(verifyPath, { ...extra, challengeId: prompt.challengeId, response });
}

/** Makes a new passkey on this device (or a phone or security key) and adds it under `name`. */
export async function addPasskey<T>(name: string): Promise<T> {
  const prompt = await api<Prompt>("/account/passkeys/options", {});
  const response = await startRegistration({ optionsJSON: prompt.options as never });
  return api<T>("/account/passkeys", { challengeId: prompt.challengeId, name, response });
}

/** A name for a new passkey from the device it is made on, e.g. "Windows" or "iPhone". */
export function deviceName(userAgent: string): string {
  if (/iPhone/.test(userAgent)) return "iPhone";
  if (/iPad/.test(userAgent)) return "iPad";
  if (/Android/.test(userAgent)) return "Android";
  if (/Mac OS X|Macintosh/.test(userAgent)) return "Mac";
  if (/Windows/.test(userAgent)) return "Windows";
  if (/Linux/.test(userAgent)) return "Linux";
  return "Passkey";
}
