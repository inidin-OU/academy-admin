"use client";

// Security builds on Lab → Images (ADR 0028): the button that asks for one, each build's node states,
// the verdict per original finding and the separate click that takes it on all nodes.

import { useConfirm } from "@/components/dialog";
import { More } from "@/components/parts";
import { Alert, heading, quiet, useData, when } from "@/components/shell";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";
import type { Image } from "./types";

/*
 * A lab image's security state (ADR 0028): a new version on its bases'
 * newest builds, built by its nodes without cache beside the version they run, and checked by the security watch as
 * soon as a node reports it. Building, taking it on all nodes and moving running courses are three clicks of their
 * own: nothing here assigns or moves by itself.
 */

/** A node's state for a security build (the API's lab-security-builds.ts). */
export type TrialState = "waiting" | "building" | "built" | "failed" | "assigned" | "active";
/** One security build as GET /api/lab/security-builds gives it. */
export interface SecurityBuild {
  versionId: string;
  imageId: string;
  key: string;
  number: number;
  fromNumber: number;
  bases: { from: string; to: string }[];
  targets: { advisory: string; package: string; version: string; severity: string }[];
  requestedAt: string;
  checkedAt: string | null;
  checkError: string | null;
  result: {
    findings: { advisory: string; package: string; severity: string; fixed: boolean; now: string | null }[];
    other: number;
    nodes: number;
  } | null;
  nodes: { nodeId: string; nodeName: string | null; wanted: number | null; state: TrialState }[];
}
/** The builds, and per open finding of a platform lab image the image it is of. */
export interface SecurityBuilds {
  builds: SecurityBuild[];
  imageOf: Record<string, { id: string; key: string }>;
}

/** Loads the security builds of the platform's images and which image each open finding belongs to. */
export const loadSecurityBuilds = () => api<SecurityBuilds>("/lab/security-builds");
/** A FROM reference without its digest: the base and its tag. */
const tagOf = (ref: string) => ref.replace(/@sha256:[0-9a-f]{64}$/, "");

/** "Build security state" for an image: asks first, then makes the version. */
export function BuildButton({
  image,
  write,
  busy,
  act,
}: {
  image: { id: string; key: string };
  write: boolean;
  busy: boolean;
  act: (fn: () => Promise<unknown>) => Promise<unknown>;
}) {
  const ask = useConfirm();
  async function build() {
    const yes = await ask.confirm({
      title: t("labImages.securityBuild.build"),
      body: t("labImages.securityBuild.confirm", { key: image.key }),
      confirmLabel: t("labImages.securityBuild.build"),
    });
    if (yes) await act(() => api(`/lab/images/${image.id}/security-build`, {}));
  }
  return (
    <>
      {ask.element}
      <button type="button" className={quiet} disabled={!write || busy} onClick={() => void build()}>
        {t("labImages.securityBuild.build")}
      </button>
    </>
  );
}

/** An image's security builds, newest first: its nodes, the check per finding, and taking it on all nodes. */
export function ImageSecurityBuilds({
  image,
  write,
  onChanged,
}: {
  image: Image;
  write: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const { data, error, busy, act } = useData(loadSecurityBuilds);
  const mine = data?.builds.filter((b) => b.imageId === image.id) ?? [];
  const changed = (fn: () => Promise<unknown>) => act(() => fn().then(onChanged));
  return (
    <section className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className={`${heading} mb-0 text-base`}>{t("labImages.securityBuild.title")}</h3>
        {!image.archivedAt && <BuildButton image={image} write={write} busy={busy} act={changed} />}
      </div>
      <More text={t("labImages.securityBuild.hint")} />
      <Alert text={error} />
      {mine.map((b, n) => (
        <BuildCard key={b.versionId} build={b} newest={n === 0} write={write} busy={busy} act={changed} />
      ))}
    </section>
  );
}

function BuildCard({
  build: b,
  newest,
  write,
  busy,
  act,
}: {
  build: SecurityBuild;
  newest: boolean;
  write: boolean;
  busy: boolean;
  act: (fn: () => Promise<unknown>) => Promise<unknown>;
}) {
  const ask = useConfirm();
  const open = b.nodes.filter((n) => n.state !== "active" && n.state !== "assigned");
  async function takeAll() {
    const yes = await ask.confirm({
      title: t("labImages.securityBuild.takeAll"),
      body: t("labImages.securityBuild.takeAllConfirm", { key: b.key, number: b.number }),
      confirmLabel: t("labImages.securityBuild.takeAll"),
    });
    // The assign route of each node (lab-images.ts), as choosing the version for one node does.
    if (yes)
      await act(async () => {
        for (const n of open)
          await api(`/lab/images/${b.imageId}/nodes/${n.nodeId}`, undefined, "PUT", { version: b.number });
      });
  }
  return (
    <div className="space-y-1 rounded border border-slate-200 px-3 py-2">
      {ask.element}
      <p className="font-medium">
        {t("labImages.securityBuild.version", { number: b.number, from: b.fromNumber, at: when(b.requestedAt) })}
      </p>
      <p className="text-slate-600">
        {b.bases.length
          ? t("labImages.securityBuild.bases", { bases: b.bases.map((x) => tagOf(x.to)).join(", ") })
          : t("labImages.securityBuild.noBases")}
      </p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {b.nodes.map((n) => (
          <li key={n.nodeId}>
            {n.nodeName ?? n.nodeId.slice(0, 8)}: {t(`labImages.securityBuild.states.${n.state}` as MessageKey)}
          </li>
        ))}
      </ul>
      <Check build={b} write={write} busy={busy} act={act} />
      {newest && open.length > 0 && (
        <button type="button" className={quiet} disabled={!write || busy} onClick={() => void takeAll()}>
          {t("labImages.securityBuild.takeAll")}
        </button>
      )}
    </div>
  );
}

/** The security watch's check of the build: per finding it was to fix, fixed or not. */
function Check({
  build: b,
  write,
  busy,
  act,
}: {
  build: SecurityBuild;
  write: boolean;
  busy: boolean;
  act: (fn: () => Promise<unknown>) => Promise<unknown>;
}) {
  const r = b.result;
  return (
    <div className="space-y-1">
      <p className="text-slate-600">
        {b.checkedAt && r
          ? t("labImages.securityBuild.checked", { at: when(b.checkedAt), nodes: r.nodes })
          : t("labImages.securityBuild.unchecked")}{" "}
        <button
          type="button"
          className={quiet}
          disabled={!write || busy}
          onClick={() => void act(() => api(`/lab/security-builds/${b.versionId}/check`, {}))}
        >
          {t("labImages.securityBuild.checkNow")}
        </button>
      </p>
      {b.checkError && (
        <p className="text-red-700">{t("labImages.securityBuild.checkError", { error: b.checkError })}</p>
      )}
      {r && (
        <>
          {r.findings.length === 0 && <p>{t("labImages.securityBuild.noTargets")}</p>}
          <ul className="space-y-0.5">
            {r.findings.map((f) => (
              <li key={`${f.advisory}|${f.package}`} className="flex flex-wrap gap-2">
                <span className="font-mono">{f.package}</span>
                <span>{f.advisory}</span>
                <span className={f.fixed ? "text-green-700" : "text-red-700"}>
                  {f.fixed
                    ? t("labImages.securityBuild.fixed")
                    : t("labImages.securityBuild.notFixed", { version: f.now ?? "?" })}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-slate-600">{t("labImages.securityBuild.other", { n: r.other })}</p>
        </>
      )}
    </div>
  );
}
