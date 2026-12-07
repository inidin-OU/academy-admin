"use client";

import { ConsoleLogPage } from "@/components/console-log-page";

/** Logs → sign-ins: the console's own log (the API's logs.ts), admins and auditors only. */
export default function SignInsLogPage() {
  return <ConsoleLogPage kind="sign-ins" />;
}
