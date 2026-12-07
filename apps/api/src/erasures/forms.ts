/** The forms of the erasure routes and the limits they share with the portal: kinds of keys, attempts, days. */
import { z } from "zod";
import { AccessFields } from "../privacy.js";

/** The kinds of keys an erasure deletes (the portal's erasure-files.ts): the first part of the key. */
export const FILE_KINDS = [
  "avatars",
  "external-evidence",
  "assignments",
  "mentoring-files",
  "covers",
  "course-files",
  "videos",
  "presentations",
  "diagrams",
  "scorm",
  "learning-packages",
  "live-files",
  "translations",
  "lab-states",
  "tickets",
] as const;
/** The portal's ALERT_AFTER: after this many failed attempts its team gets a ticket. */
export const STUCK_AFTER = 5;

const ConfirmName = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .describe("The organisation's name, typed exactly as the list shows it: the confirmation");
/** Erasing a due organisation: its name typed in, with the purpose and ticket of privacy.ts. */
export const EraseOrganisation = z.object({
  confirmName: ConfirmName,
  ...AccessFields,
});
/** How long an entered instruction waits for the second person before it runs out. */
export const INSTRUCTION_DAYS = 7;
/** The first person: the instruction as checked by hand in its ticket. */
export const EnterInstruction = z.object({
  confirmName: ConfirmName,
  /** Ticked by the person: they checked who instructed and with what authority, in the ticket. */
  confirmed: z.literal(true),
  reference: z.string().trim().min(10).max(500),
  ...AccessFields,
});
/** The second person: the name typed again, with their own purpose and the same ticket. */
export const ConfirmInstruction = z.object({ confirmName: ConfirmName, ...AccessFields });
/** Withdrawing a waiting instruction, with why. */
export const WithdrawInstruction = z.object({ note: z.string().trim().min(5).max(1000) });
/** "Retry now" for stuck deletions: the refused files (optionally of one kind) or the undone erasures. */
export const RetryStuck = z
  .object({
    what: z
      .enum(["files", "replays"])
      .describe("files: files of erased people the store refused; replays: erasures a restore undid"),
    kind: z.enum(FILE_KINDS).optional().describe("Files only: just this kind of key"),
  })
  .strict();
