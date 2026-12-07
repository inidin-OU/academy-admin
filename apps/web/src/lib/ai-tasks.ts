import { PURPOSE_DEFAULT, PURPOSES, purposeSource, type Purpose, type Routes } from "./ai";

/** The tasks of the AI page in their groups, in the order the page shows them. */
export const MAIN = PURPOSES.filter((p) => /^(chat|lab)\./.test(p) && !p.startsWith("chat.studio."));
export const SPEECH = PURPOSES.filter((p) => /^(transcription|speech|pronunciation|voice)\./.test(p));
export const STUDIO = PURPOSES.filter((p) => p.startsWith("chat.studio."));
export const TASK_GROUPS = [
  { key: "text", purposes: [...MAIN, "embeddings"] as Purpose[] },
  { key: "speech", purposes: SPEECH },
  { key: "studio", purposes: STUDIO },
] as const;
export type TaskGroupKey = (typeof TASK_GROUPS)[number]["key"];

/** The tasks whose lack turns a function off, with nothing to step in: the AI itself, knowledge search, reading aloud. */
export const REQUIRED_TASKS: readonly Purpose[] = ["chat.default", "embeddings", "speech.narration"];

/** A task is set when it has providers of its own or takes those of the task it falls back to. */
export function taskSet(routes: Routes, purpose: Purpose): boolean {
  if (routes[purpose]?.length) return true;
  const from = PURPOSE_DEFAULT[purpose];
  return !!from && purposeSource(from, (p) => (routes[p]?.length ?? 0) > 0) !== null;
}

/** A group's summary: how many of its tasks are set, and the required ones that are not. */
export function groupState(routes: Routes, purposes: readonly Purpose[]) {
  const set = purposes.filter((p) => taskSet(routes, p)).length;
  const missing = purposes.filter((p) => REQUIRED_TASKS.includes(p) && !taskSet(routes, p));
  return { set, total: purposes.length, missing };
}
