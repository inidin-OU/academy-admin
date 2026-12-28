// The console's root layout: metadata, the nonce-ready render, and the pages' error reports (the portal's ADR 0669).
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { connection } from "next/server";
import { ErrorReports } from "@/components/error-reports";
import { t } from "@/lib/i18n";
import "./globals.css";

export const metadata: Metadata = {
  title: t("product"),
  icons: { icon: "/favicon.ico" },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, colorScheme: "light" };

/**
 * Every page renders for its request: Next puts the script nonce of src/proxy.ts on its own scripts
 * only then; a page prerendered at build time has no nonce, and the policy blocks its scripts.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection();
  return (
    <html lang="en">
      <body>
        {/* The pages' uncaught errors go to Logs → Errors and events (the portal's ADR 0669). */}
        <ErrorReports />
        {children}
      </body>
    </html>
  );
}
