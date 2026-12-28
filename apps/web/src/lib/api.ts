// The web's calls of the console's API: JSON in and out, the session cookie along, an answer other than 2xx as ApiError.

/** The console's API is /api on its own host: the session cookie goes along, nothing else is needed. */
export class ApiError extends Error {
  /** `detail`: the API's own message, e.g. what a provider answered. */
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: string | null = null,
  ) {
    super(code);
  }
}

/** A call to the console's API: GET without a body, POST with one; `method` and `payload` for others. */
export async function api<T>(
  path: string,
  body?: unknown,
  method?: "PUT" | "PATCH" | "DELETE",
  payload?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const sent = method ? payload : body;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: sent === undefined ? headers : { ...headers, "content-type": "application/json" },
      body: sent === undefined ? undefined : JSON.stringify(sent),
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "network");
  }
  // swallow-ok: an answer without a JSON body; its status says what failed
  const data = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
  if (!res.ok)
    throw new ApiError(res.status, data?.error ?? "error", typeof data?.message === "string" ? data.message : null);
  return data as T;
}

/**
 * A GET with request headers: a search term and the purpose (components/access-purpose.tsx) go as
 * headers, never in the address, which the server's access log keeps.
 */
export const read = <T>(path: string, headers: Record<string, string>) =>
  api<T>(path, undefined, undefined, undefined, headers);

export interface Staff {
  id: string;
  email: string;
  name: string;
  roles: string[];
}
export type Next =
  | { next: "password"; ticket: string }
  | { next: "enroll"; ticket: string; secret: string; uri: string }
  | { next: "totp"; ticket: string; methods: ("totp" | "passkey")[] }
  | { next: "done"; staff: Staff };

/**
 * One of the platform's own files for the course factory's register (portal ADR 0404): the bytes as
 * the body, what it is in the address, the person's words (the confirmation they ticked, the proof)
 * as headers. Answers the platform job, done or still on its way.
 */
export async function uploadKitFile(
  file: File,
  q: {
    origin: string;
    confirmed: boolean;
    declaration?: string;
    licenceProof?: string;
    topicId?: string;
    replaces?: string;
    title?: string;
  },
): Promise<{
  job: {
    id: string;
    status: string;
    result?: Record<string, unknown> | null;
    error?: string | null;
    code?: string | null;
    detail?: string | null;
  };
}> {
  const params = new URLSearchParams({ name: file.name, origin: q.origin, confirmed: String(q.confirmed) });
  if (q.topicId) params.set("topicId", q.topicId);
  if (q.replaces) params.set("replaces", q.replaces);
  if (q.title) params.set("title", q.title);
  const headers: Record<string, string> = { "content-type": "application/octet-stream" };
  if (q.declaration) headers["x-kit-declaration"] = encodeURIComponent(q.declaration);
  if (q.licenceProof) headers["x-kit-licence-proof"] = encodeURIComponent(q.licenceProof);
  let res: Response;
  try {
    res = await fetch(`/api/kits/files?${params.toString()}`, {
      method: "POST",
      headers,
      body: file,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "network");
  }
  // swallow-ok: an answer without a JSON body; its status says what failed
  const data = (await res.json().catch(() => null)) as { error?: string; message?: string; job?: unknown } | null;
  if (!res.ok)
    throw new ApiError(res.status, data?.error ?? "error", typeof data?.message === "string" ? data.message : null);
  return data as never;
}
