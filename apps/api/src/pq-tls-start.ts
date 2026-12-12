/** Sets the process's post-quantum TLS defaults when imported: the first import of every entry point. */
import { applyPqTlsDefaults } from "./pq-tls.js";

// TLS 1.3 and the post-quantum groups for every connection a library opens on its own (ADR 0030), before
// anything connects; main.ts and the command-line tools import this first.
applyPqTlsDefaults();
