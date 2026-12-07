import { api, ApiError } from "@/lib/api";

/**
 * Platform jobs (the portal's ADR 0262): what the console asks the portal to do with its own mail,
 * object store, Redis or accounts. A route waits a few seconds for the portal; a job still on its
 * way comes back as 202 and the page follows it here.
 */
export type JobStatus = "queued" | "running" | "done" | "failed";
export interface Job {
  id: string;
  kind: string;
  status: JobStatus;
  result: Record<string, unknown> | null;
  error: string | null;
  code: string | null;
  detail: string | null;
  requestedBy: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}
export type Pending = { id: string; status: "queued" | "running" };

export const isFinished = (j: Job | Pending): j is Job => j.status === "done" || j.status === "failed";

/** How long a page follows a job before it gives up (the job goes on in the portal). */
const FOLLOW_MS = 120_000;

/**
 * Follows a job a route handed back until the portal finished it: its result when done; a failed
 * one throws its console error code. `get` and `pause` are there for the tests.
 */
export async function follow<R = Record<string, unknown>>(
  job: Job | Pending,
  get: (id: string) => Promise<Job> = (id) => api<{ job: Job }>(`/jobs/${id}`).then((r) => r.job),
  pause: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<R> {
  const started = Date.now();
  let current = job;
  while (!isFinished(current)) {
    if (Date.now() - started > FOLLOW_MS) throw new ApiError(202, "job_pending");
    await pause(1000);
    current = await get(current.id);
  }
  if (current.status === "failed") throw new ApiError(409, current.code ?? "job_failed", current.detail);
  return (current.result ?? {}) as R;
}

/** Calls a job route and follows its job: the job's result, beside what else the route answered. */
export async function runJob<R = Record<string, unknown>, E extends object = object>(
  path: string,
  body?: unknown,
  method?: "PUT" | "PATCH" | "DELETE",
  payload?: unknown,
): Promise<{ result: R; answer: E & { job: Job | Pending } }> {
  const answer = await api<E & { job: Job | Pending }>(path, body, method, payload);
  return { result: await follow<R>(answer.job), answer };
}
