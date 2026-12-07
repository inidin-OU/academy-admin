"use client";

import { ConsoleLogPage } from "@/components/console-log-page";

/** Logs → access: the console's own log (the API's logs.ts), admins and auditors only. */
export default function AccessLogPage() {
  return <ConsoleLogPage kind="access" />;
}
