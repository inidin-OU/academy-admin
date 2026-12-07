/** The kit routes' query forms: the job and register filters and a platform file's description for the register. */
import { z } from "zod";
import { kitJobStatuses } from "../kits-catalog.js";

/** What the list of every factory job filters by: a job's status, or all that still run. */
export const JOB_FILTERS = [...kitJobStatuses, "active"] as const;
/** The filter of every factory job of the platform's topics. */
export const JobsQuery = z.object({ status: z.enum(JOB_FILTERS).optional() });
/** Where a source in the shared register stands. */
export const REGISTER_STATUSES = ["pending", "ok", "changed", "withdrawn", "gone"] as const;
/** The filter of the shared register. */
export const RegisterQuery = z.object({ status: z.enum(REGISTER_STATUSES).optional() });

/**
 * One of the platform's own files for the register (portal ADR 0404): what it is, as the person who
 * uploads says, in the query; the bytes as the body. Keeping its text takes the ticked confirmation
 * as the person saw it, a licence for keeping its proof (the portal's rules of ADR 0400).
 */
export const KIT_FILE_ORIGINS = ["licensed_analysis", "own", "licensed_permanent"] as const;
/** A platform file's description for the register, from the query and the uploading person's headers. */
export const KitFileQuery = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .refine((n) => !/[\\/]/.test(n), "a file name, no folders"),
    title: z.string().trim().max(300).optional(),
    origin: z.enum(KIT_FILE_ORIGINS).default("licensed_analysis"),
    confirmed: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    declaration: z.string().trim().max(2000).optional(),
    licenceProof: z.string().trim().max(2000).optional(),
    topicId: z.uuid().optional(),
    replaces: z.uuid().optional(),
  })
  .refine((b) => b.origin === "licensed_analysis" || (b.confirmed && Boolean(b.declaration)), {
    message: "keeping the text needs the confirmation",
    path: ["confirmed"],
  })
  .refine((b) => b.origin !== "licensed_permanent" || Boolean(b.licenceProof), {
    message: "a licence for keeping needs its proof",
    path: ["licenceProof"],
  });
/**
 * The largest platform file for the register: what the console's proxy lets through (16 MB,
 * deploy/nginx-admin.conf and docker/site.caddy), so the page can say it and a larger file is
 * refused here with that limit, not by the proxy. The file
 * goes to the portal as bytes of a platform job; a larger limit needs streaming to the object store.
 */
export const KIT_FILE_MAX = 16 * 1024 * 1024;
