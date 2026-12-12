"use client";

/**
 * A lab node on Server → Updates (ADR 0029, step U6): installing docker, containerd or runc, restarting their services
 * or the server ends the learners' sessions on it. So the node is drained first (no new sessions; the running ones
 * end by themselves), and taken back once the update is in. The API refuses those orders until it is drained.
 */
import { quiet, useMay } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { UpdateServer } from "./update-model";

/** The node's state and the buttons to drain it and take it back. */
export function LabNodeBar({
  node,
  busy,
  act,
}: {
  node: NonNullable<UpdateServer["labNode"]>;
  busy: boolean;
  act: (fn: () => Promise<unknown>) => Promise<unknown>;
}) {
  const write = useMay("labNodes");
  const draining = node.status === "draining";
  const set = (status: "active" | "draining") =>
    act(() => api(`/lab/nodes/${node.id}/status`, undefined, "PUT", { status }));
  return (
    <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
      <p>
        {t(draining ? "serverUpdates.lab.draining" : "serverUpdates.lab.active", {
          name: node.name,
          sessions: node.sessions,
        })}
      </p>
      <p className="mt-1">
        {draining && node.sessions === 0 ? t("serverUpdates.lab.ready") : t("serverUpdates.lab.why")}
      </p>
      {write && (
        <button
          type="button"
          className={`${quiet} mt-2`}
          disabled={busy}
          onClick={() => void set(draining ? "active" : "draining")}
        >
          {t(draining ? "serverUpdates.lab.takeBack" : "serverUpdates.lab.drain")}
        </button>
      )}
    </div>
  );
}
