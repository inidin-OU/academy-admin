"use client";

// A lab node's images on the nodes page, and the node as the page receives it from the API.
import Link from "next/link";
import { useState } from "react";
import { field, number } from "@/components/shell";
import { FormDialog, type DialogState } from "@/components/dialog";
import { Steps } from "@/components/parts";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

/*
 * A lab node's sandbox as it reports it (the portal's ADR 0445): runtime, gVisor and where it keeps
 * its images. Which images it builds is Lab → Images (the portal's ADR 0493). And the join for a new
 * node: by its pairing code in the private network (ADR 0492), with a token through a tunnel.
 */

type Pool = { id: string; name: string } | null;
/** One image on a node, as the API's lab-node-live.ts gives it. */
export interface NodeImage {
  key: string;
  own: boolean;
  wanted: number | null;
  active: number | null;
  state: "waiting" | "building" | "active" | "failed" | "removing";
  builtAt: string | null;
  sizeMb: number | null;
  /** Older versions it keeps for running courses (ADR 0014), newest first; an older answer has none. */
  held?: { number: number; state: "waiting" | "building" | "built" | "failed" }[];
}
/** A lab node as GET /api/lab/nodes lists it: its state, capacity, images and sandbox. */
export interface Node {
  id: string;
  name: string;
  pool: Pool;
  status: "active" | "draining" | "removed";
  up: boolean;
  lastSeenAt: string | null;
  version: string | null;
  languages: string[];
  /** Images it runs, and images chosen for it (lab_node_images). */
  images: number;
  imagesWanted: number;
  imageList: NodeImage[];
  cpus: number | null;
  load1: number | null;
  memUsedPct: number | null;
  diskUsedPct: number | null;
  sessions: number;
  running: number;
  slots: number | null;
  availabilityPct: number | null;
  tunnelIp: string | null;
  /** A tunnel node without its preshared key: left out of the tunnel until it joins again (portal ADR 0617). */
  tunnelRejoin: boolean;
  /** Its sandbox as it reports it, with where docker keeps its images and how full that disk is. */
  sandbox: {
    runtime: "process" | "container";
    gvisor: string | null;
    storage: { dir: string; totalMb: number; freeMb: number; usedMb?: number } | null;
  } | null;
  remote: boolean;
}
/** A new join: a node that paired by its code (portal ADR 0492), or a tunnel's token once with its command. */
export type Made =
  | { way: "wireguard"; token: string; command: string; paired?: undefined }
  | { way: "internal"; paired: true; address: string };

/** Below this much room for images the console says how to move them. */
const LOW_ROOM_MB = 100 * 1024;
const gb = (mb: number) => number.format(Math.round(mb / 102.4) / 10);

/** Where a remote node keeps its images, how much room is left there, and where its images are chosen. */
export function NodeImages({ n }: { n: Node }) {
  if (!n.remote) return null;
  const s = n.sandbox?.storage ?? null;
  return (
    <div className="space-y-1 border-t border-slate-100 pt-3 text-xs">
      {s ? (
        <p className={s.freeMb < LOW_ROOM_MB ? "text-amber-900" : "text-slate-600"}>
          {t("lab.sandbox.storage", { dir: s.dir, free: gb(s.freeMb), total: gb(s.totalMb) })}
          {s.usedMb !== undefined && ` · ${t("lab.sandbox.storageUsed", { used: gb(s.usedMb) })}`}
          {s.freeMb < LOW_ROOM_MB && <span className="block">{t("lab.sandbox.storageLow")}</span>}
        </p>
      ) : (
        <p className="text-slate-600">{t("lab.sandbox.storageUnknown")}</p>
      )}
      <p className="text-slate-500">
        {t("lab.sandbox.imagesThere")}{" "}
        <Link className="text-brand-600 hover:underline" href="/lab/images">
          {t("lab.sandbox.imagesLink")}
        </Link>
      </p>
    </div>
  );
}

/** How the new server joins: paired, it joins by itself; through a tunnel, the node installer with its token in one line. */
function JoinSteps({ made }: { made: Made }) {
  if (made.paired) return <p className="text-sm text-emerald-800">{t("lab.pair.done", { address: made.address })}</p>;
  return <Steps items={[{ title: t("lab.tunnelCommand"), copy: made.command }]} />;
}

/** A join for a new server: its pairing code (in the private network), its name and its pool. */
export function JoinDialog({
  dialog,
  write,
  reload,
  way,
}: {
  dialog: DialogState["props"];
  write: boolean;
  reload: () => Promise<unknown>;
  /** In the private network the node pairs by its code (portal ADR 0492); a tunnel gets a token. */
  way: "internal" | "wireguard" | null;
}) {
  const [orgs, setOrgs] = useState<{ id: string; name: string }[] | null>(null);
  const pairs = way === "internal";
  return (
    <FormDialog
      {...dialog}
      title={pairs ? t("lab.pair.title") : t("lab.newJoin")}
      description={pairs ? t("lab.pair.hint") : t("lab.joinsHint")}
      submitLabel={pairs ? t("lab.pair.submit") : t("lab.makeJoin")}
      disabled={!write}
      onSubmit={async (f) => {
        const tenantId = String(f.get("tenantId") ?? "");
        const code = pairs ? String(f.get("code") ?? "").trim() : "";
        const r = await api<Made>("/lab/joins", {
          name: String(f.get("name")),
          tenantId: tenantId || null,
          ...(code ? { code } : {}),
        });
        await reload();
        return <JoinSteps made={r} />;
      }}
    >
      {pairs && (
        <label className="grid gap-1">
          {t("lab.pair.code")}
          <textarea className={`${field} font-mono text-xs`} name="code" required rows={3} disabled={!write} />
          <span className="text-xs text-slate-500">{t("lab.pair.codeHint")}</span>
        </label>
      )}
      <label className="grid gap-1">
        {t("lab.joinName")}
        <input className={field} name="name" required pattern="[a-z0-9][a-z0-9\-]{0,39}" disabled={!write} />
      </label>
      <label className="grid gap-1">
        {t("lab.joinPool")}
        <select
          name="tenantId"
          className={field}
          disabled={!write}
          onFocus={() => {
            if (!orgs)
              void api<{ organisations: { id: string; name: string }[] }>("/organisations")
                .then((r) => setOrgs(r.organisations))
                .catch(() => setOrgs([]));
          }}
        >
          <option value="">{t("lab.sharedPool")}</option>
          {orgs?.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
    </FormDialog>
  );
}
