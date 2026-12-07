/** What the maintenance page reads from the API, its phases, and how its forms read times and notes. */
import type { useConfirm } from "@/components/dialog";
import { fromInput, toInput } from "@/lib/dates";

/** The languages a window's public note can be written in. */
export const LANGUAGES = ["en", "de", "fr", "es", "it", "et"] as const;
/** Each note language by its own name. */
export const LANGUAGE_NAMES: Record<(typeof LANGUAGES)[number], string> = {
  en: "English",
  de: "Deutsch",
  fr: "Français",
  es: "Español",
  it: "Italiano",
  et: "Eesti",
};

/** Where a maintenance window stands: planned, announced, about to lock, locked, being tested, over or called off. */
export type Phase = "draft" | "announced" | "warning" | "locked" | "testing" | "ended" | "cancelled";
/** A backup taken in a window, and its restore if one was run. */
export interface Backup {
  id: string;
  status: "running" | "done" | "failed";
  startedAt: string;
  finishedAt: string | null;
  sizeBytes: number | null;
  checksum: string | null;
  error: string | null;
  restoredAt: string | null;
  restoreStatus: "running" | "done" | "failed" | null;
  restoreError: string | null;
}
/** A maintenance window with its record: who planned, announced, locked and ended it, its notices and backups. */
export interface Window {
  id: string;
  phase: Phase;
  startsAt: string;
  plannedEndAt: string;
  reason: string;
  publicNote: Record<string, string>;
  shortNotice: string | null;
  announcedAt: string | null;
  announcedBy: string | null;
  changedAt: string | null;
  lockStart: string | null;
  lockedBy: string | null;
  testingSince: string | null;
  testAccounts: string[];
  endedAt: string | null;
  endedBy: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  createdBy: string;
  createdAt: string;
  overrun: boolean;
  notices: Partial<Record<"announced" | "changed" | "cancelled" | "live_affected", { sent: number; failed: number }>>;
  backups: Backup[];
  /** Live sessions in this window's time (open and locked windows; each its own). */
  affected: Affected[];
}
/** A live session that falls into a window's time. */
export interface Affected {
  id: string;
  title: string;
  organisation: string;
  host: string | null;
  hostEmail: string | null;
  startsAt: string;
  minutes: number;
}
/** What still runs on the platform while it is locked: factory steps, lab and live sessions, jobs. */
export interface Status {
  factorySteps: number;
  labSessions: number;
  liveSessions: number;
  jobs: number;
  quiet: boolean;
}
/** A deploy that waits for the deploy gate to open. */
export interface Waiting {
  commit: string;
  subject: string | null;
  requestedAt: string;
}
/** The page's data (GET /maintenance): the windows, the deploy gate and its queue, the recipients and the state. */
export interface Data {
  windows: Window[];
  deployGate: boolean;
  waitingDeploys: Waiting[];
  recipients: number;
  leadHours: number;
  status: Status;
}

/** datetime-local holds the wall clock without a zone: read and filled in the viewer's zone (lib/dates.ts). */
export const local = (iso: string) => toInput(iso);
/** A form's datetime-local value as an instant, or "" when it holds none. */
export const instant = (value: FormDataEntryValue | null) => fromInput(String(value ?? "")) ?? "";
/** The public note per language from a form, without the empty ones. */
export const notesOf = (f: FormData) =>
  Object.fromEntries(LANGUAGES.map((l) => [l, String(f.get(`note-${l}`) ?? "").trim()]).filter(([, v]) => v));
/** Whether a window holds the portal locked (locked or being tested). */
export const locked = (p: Phase) => p === "locked" || p === "testing";
/** Whether a window is still ahead (planned, announced or about to lock). */
export const open = (p: Phase) => p === "draft" || p === "announced" || p === "warning";

/** How the page runs an action: shows its error and reloads after it. */
export type Act = <R>(fn: () => Promise<R>) => Promise<R | undefined>;
/** The page's confirm and prompt dialogs. */
export type Ask = ReturnType<typeof useConfirm>;
