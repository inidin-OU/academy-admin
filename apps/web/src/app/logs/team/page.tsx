"use client";

import { ConsoleLogPage } from "@/components/console-log-page";

/** Logs → team: the console's own log (the API's logs.ts), admins and auditors only. */
export default function TeamLogPage() {
  return <ConsoleLogPage kind="team" />;
}
