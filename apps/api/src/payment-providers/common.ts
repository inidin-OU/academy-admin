/**
 * How every provider is called: the error, the one request function with its timeout and no redirects,
 * and the scrubbing that keeps a key out of every message. Shared by the provider files.
 */
import { unreadBody } from "../ignored.js";

/** A provider's error answer. `status` 0: it could not be reached. The message never holds a key. */
export class PaymentError extends Error {
  constructor(
    readonly provider: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** A provider's JSON answer, read loosely. */
export type Obj = Record<string, any>;

/** Every secret given, taken out of a text that goes on (a provider may echo what it was sent). */
const scrub = (text: string, secrets: readonly string[]) =>
  secrets.filter((s) => s && s.length >= 6).reduce((t, s) => t.split(s).join("…"), text);

interface Sent {
  status: number;
  ok: boolean;
  json: Obj;
  raw: string;
}

/** Calls a provider once: no redirect, a timeout, and secrets scrubbed from the error when it can't be reached. */
export async function send(
  provider: string,
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number },
  secrets: readonly string[],
): Promise<Sent> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? "GET",
      headers: init.headers,
      body: init.body,
      signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
      // The addresses are fixed; a key must not follow a redirect elsewhere.
      redirect: "error",
    });
  } catch (err) {
    throw new PaymentError(
      provider,
      0,
      scrub(`${provider} could not be reached: ${err instanceof Error ? err.message : String(err)}`, secrets),
    );
  }
  const raw = await res.text().catch(unreadBody("payments.provider", ""));
  let json: Obj = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    json = parsed && typeof parsed === "object" ? (parsed as Obj) : {};
  } catch {
    // Not JSON.
  }
  return { status: res.status, ok: res.ok, json, raw };
}

/** A provider's error with every secret scrubbed out, cut to 500 characters. */
export const fail = (provider: string, status: number, message: string, secrets: readonly string[]) =>
  new PaymentError(provider, status, scrub(message, secrets).slice(0, 500));
/** A Basic authorization header of a user and password. */
export const basic = (user: string, password: string) =>
  `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
