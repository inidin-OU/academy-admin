"use client";

import { ConsoleLogPage } from "@/components/console-log-page";

/** Logs → changes: the console's own log (the API's logs.ts), admins and auditors only. */
export default function ChangesLogPage() {
  return <ConsoleLogPage kind="changes" />;
}
