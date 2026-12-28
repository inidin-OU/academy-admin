"use client";

/**
 * The console's pages report their uncaught errors to Logs → Errors and events (the portal's ADR 0669, the
 * console's ADR 0051): the window's errors and rejected promises here, the error pages' through `reportPageError`.
 * Same origin, so the team member's session cookie goes along; the API takes reports of signed-in members only.
 */
import { useEffect, useRef } from "react";
import { useParams, usePathname } from "next/navigation";
import {
  configureErrorReports,
  installErrorReports,
  pagePattern,
  reportClientError,
  reportRequest,
  type PageParams,
  type ReportSender,
} from "@/lib/client-errors";

/** Posts a report to the console's own `/api/logs/events/client`. */
const consoleSender: ReportSender = (report) =>
  fetch("/api/logs/events/client", { ...reportRequest(report), credentials: "same-origin" });

/** Reports an error an error page caught, for the page it happened on. */
export function reportPageError(error: unknown, pathname: string, params: PageParams = {}): void {
  configureErrorReports(consoleSender);
  reportClientError(error, pagePattern(pathname, params));
}

/** Mounted once in the root layout: sets the sender and listens for uncaught errors. */
export function ErrorReports() {
  const pathname = usePathname();
  const params = useParams() ?? {};
  const pattern = pagePattern(pathname ?? "/", params);
  // The listener below reads the current page's pattern; kept up to date after each render.
  const page = useRef(pattern);
  useEffect(() => {
    page.current = pattern;
  }, [pattern]);

  useEffect(() => {
    configureErrorReports(consoleSender);
    return installErrorReports(() => page.current);
  }, []);
  return null;
}
