/** What the erasures page reads from the API, a job's result, and the button styles its dialogs share. */
import type { Job } from "@/lib/jobs";

/** An organisation that left: why and when it is erased, its notices, where it stands and its last job. */
export interface Leaving {
  tenantId: string;
  name: string;
  slug: string;
  basis: "switch" | "termination";
  exportEndedAt: string;
  eraseAt: string;
  firstNoticeAt: string | null;
  lastNoticeAt: string | null;
  dueTicketAt: string | null;
  state: "scheduled" | "notices_missing" | "lab_node" | "due";
  job: Job | null;
}
/** An erasure on the controller's instruction, entered by one person, waiting for a second (the portal's ADR 0439). */
export interface Instruction {
  id: string;
  tenantId: string;
  organisation: string;
  ticket: number;
  reference: string;
  requestedAt: string;
  expiresAt: string;
  expired: boolean;
  requestedBy: { name: string | null; email: string } | null;
  mine: boolean;
}
/** What the page reads: the organisations leaving, the ones erased lately and the waiting instructions. */
export interface Schedule {
  portalReady: boolean;
  organisations: Leaving[];
  erased: Job[];
  instructions: Instruction[];
  instructionDays: number;
}
/** What an erasure job reports when it is done. */
export interface Result {
  organisation?: string;
  members?: number;
  accountsGone?: number;
  files?: number;
  accountingArchived?: Record<string, number>;
  afterRestore?: boolean;
}

/** The accounting records kept aside by an erasure, summed over their kinds. */
export const archivedOf = (r: Result) => Object.values(r.accountingArchived ?? {}).reduce((a, b) => a + b, 0);

/** The red-edged button that enters an instruction or confirms one. */
export const danger =
  "rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-medium text-red-800 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50";
/** The plain button that withdraws an instruction. */
export const quietButton =
  "rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-brand-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";
