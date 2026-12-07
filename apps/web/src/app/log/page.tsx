import { redirect } from "next/navigation";

/** The log moved into the Logs area: an old link or bookmark lands on the platform log. */
export default function OldLogPage() {
  redirect("/logs/platform");
}
