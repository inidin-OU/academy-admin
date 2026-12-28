"use client";

// The security build row of a lab image finding (ADR 0028): its verdict or node state and the build button.

import Link from "next/link";
import { useData, useMay } from "@/components/shell";
import { t, type MessageKey } from "@/lib/i18n";
import { BuildButton, loadSecurityBuilds, type SecurityBuilds } from "../lab/images/security-builds";

/*
 * A platform lab image's finding and its security state (ADR 0028):
 * "Build security state" on the finding, and once a build is there whether its check found the finding fixed. The
 * rest (its nodes, taking it on them) is on Lab → Images.
 */

/** Without the right to read lab images (or on an error) there are simply no builds to show. */
const none: SecurityBuilds = { builds: [], imageOf: {} };
const load = () => loadSecurityBuilds().catch(() => none);

/** The builds for the page's findings, with what acting on them needs. */
export function useFindingBuilds() {
  const { data, busy, act } = useData(load);
  const write = useMay("labImages");
  return { builds: data ?? none, busy, act, write };
}

/** The row in a finding of a platform lab image: the newest build's verdict on it, and the button. */
export function FindingBuild({
  finding: f,
  builds: { builds, busy, act, write },
}: {
  finding: { id: string; advisory: string; package: string };
  builds: ReturnType<typeof useFindingBuilds>;
}) {
  const image = builds.imageOf[f.id];
  if (!image) return null;
  const build = builds.builds.find((b) => b.imageId === image.id);
  const verdict = build?.result?.findings.find((x) => x.advisory === f.advisory && x.package === f.package);
  // Its verdict once checked; before that, how far its first node is.
  const state = verdict
    ? verdict.fixed
      ? t("labImages.securityBuild.fixed")
      : t("labImages.securityBuild.notFixed", { version: verdict.now ?? "?" })
    : build && !build.checkedAt
      ? t(`labImages.securityBuild.states.${build.nodes[0]?.state ?? "waiting"}` as MessageKey)
      : null;
  return (
    <>
      <dt className="text-slate-500">{t("labImages.securityBuild.title")}</dt>
      <dd className="flex flex-wrap items-center gap-2">
        {build && state && <span>{t("labImages.securityBuild.onFinding", { number: build.number, state })}</span>}
        <BuildButton image={image} write={write} busy={busy} act={act} />
        <Link className="text-sm text-brand-600 hover:underline" href="/lab/images">
          {t("labImages.securityBuild.open")}
        </Link>
      </dd>
    </>
  );
}
