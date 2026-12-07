"use client";

import Link from "next/link";
import { number } from "@/components/shell";
import { Fact, Facts, More } from "@/components/parts";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

/** What the lab tab needs of an organisation (GET /api/organisations). */
interface LabOrg {
  id: string;
  /** Its administrators build their own lab images, for its own lab nodes (the portal's ADR 0493 K5). */
  labImagesAllowed: boolean;
  /** Its own lab nodes (not removed): only there its own images run (plan E7). */
  labNodes: number;
}

/**
 * The organisation's lab tab: its own nodes, and whether its administrators may build lab images of
 * their own (Manage → Lab images in the portal). Its own here, so the switch isn't hidden among AI.
 */
export function OrganisationLab({
  org: o,
  busy,
  act,
  canWrite,
}: {
  org: LabOrg;
  busy: boolean;
  act: <R>(fn: () => Promise<R>) => Promise<R | undefined>;
  canWrite: boolean;
}) {
  return (
    <>
      <h3 className="font-semibold">{t("organisations.lab.title")}</h3>
      <More text={t("organisations.lab.hint")} />
      <Facts>
        <Fact label={t("organisations.lab.nodes")}>
          <span className="flex flex-wrap items-center gap-2">
            <span className={o.labNodes ? "tabular-nums" : "text-amber-800"}>
              {o.labNodes ? number.format(o.labNodes) : t("organisations.lab.noNodes")}
            </span>
            <Link className="text-brand-600 hover:underline" href="/lab/nodes">
              {t("organisations.lab.toNodes")}
            </Link>
          </span>
        </Fact>
      </Facts>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={o.labImagesAllowed}
          disabled={!canWrite || busy}
          onChange={(e) =>
            void act(() => api(`/organisations/${o.id}/lab-images`, undefined, "PUT", { enabled: e.target.checked }))
          }
        />
        {t("organisations.labImagesAllowed")}
      </label>
    </>
  );
}
