"use client";

import { ConsoleLogPage } from "@/components/console-log-page";

/** Logs → mcp: the console's own log (the API's logs.ts), admins and auditors only. */
export default function McpLogPage() {
  return <ConsoleLogPage kind="mcp" />;
}
