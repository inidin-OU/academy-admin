"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { when } from "@/lib/dates";
import { t } from "@/lib/i18n";

interface Current {
  id: string;
  phase: "announced" | "warning" | "locked" | "testing";
  startsAt: string;
  plannedEndAt: string;
}

/**
 * Over every page of the console while a maintenance lock is on (the portal's ADR 0284): what the team
 * changes now is in the portal's tables, and a restore would take it back. Announced windows show too.
 */
export function MaintenanceBar() {
  const [current, setCurrent] = useState<Current | null>(null);
  useEffect(() => {
    let stop = false;
    const ask = () =>
      api<{ current: Current | null }>("/maintenance/current").then(
        (r) => {
          if (!stop) setCurrent(r.current);
        },
        () => {},
      );
    void ask();
    const timer = setInterval(ask, 30_000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, []);
  if (!current) return null;
  const lock = current.phase === "locked" || current.phase === "testing";
  return (
    <p
      role="status"
      className={`rounded-lg px-3 py-2 text-sm ${lock ? "bg-red-50 font-medium text-red-800" : "bg-amber-50 text-amber-900"}`}
    >
      {lock
        ? t(current.phase === "testing" ? "maintenance.bar.testing" : "maintenance.bar.locked", {
            since: when(current.startsAt),
          })
        : t("maintenance.bar.announced", { from: when(current.startsAt) })}{" "}
      <Link href="/maintenance" className="underline">
        {t("maintenance.title")}
      </Link>
    </p>
  );
}
