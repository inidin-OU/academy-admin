"use client";

import { ConsoleLogPage } from "@/components/console-log-page";

/** Logs → console: the console's own log (the API's logs.ts), admins and auditors only. */
export default function AllLogPage() {
  return <ConsoleLogPage kind="all" />;
}
