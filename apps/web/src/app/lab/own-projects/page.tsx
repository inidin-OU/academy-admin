"use client";

import { useState } from "react";
import { Alert, bytes, card, danger, number, Shell, Title, useMay, useData } from "@/components/shell";
import { useConfirm } from "@/components/dialog";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { follow, type Job, type Pending } from "@/lib/jobs";

interface Report {
  projects: number;
  organisations: number;
  bytes: number;
  inSession: number;
  byOrganisation: { tenantId: string; name: string; projects: number }[];
}
const load = () => api<{ report: Report }>("/lab/own-projects").then((r) => r.report);

/** The old own lab projects of organisation accounts: what there is, by organisation, and deleting them (a platform job). */
export default function OwnProjectsPage() {
  return (
    <Shell>
      <OwnProjectsBody />
    </Shell>
  );
}

function OwnProjectsBody() {
  const { data, error, busy, act } = useData(load);
  const write = useMay("labOwnProjects");
  const [deleted, setDeleted] = useState<{ deleted: number; organisations: number } | null>(null);
  const cell = "px-3 py-1.5";
  const ask = useConfirm();

  async function remove(r: Report) {
    const ok = await ask.confirm({
      title: t("lab.ownDelete"),
      body: t("lab.ownDeleteConfirm", {
        projects: number.format(r.projects - r.inSession),
        organisations: number.format(r.organisations),
      }),
      confirmLabel: t("lab.ownDelete"),
      danger: true,
    });
    if (!ok) return;
    setDeleted(null);
    void act(async () => {
      const { job } = await api<{ job: Job | Pending }>("/lab/own-projects/delete", { confirm: true });
      setDeleted(await follow<{ deleted: number; organisations: number }>(job));
    });
  }
  return (
    <>
      {ask.element}
      <Title title={t("lab.ownTitle")} intro={t("lab.ownIntro")} />
      <Alert text={error} />
      {deleted && (
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          {t("lab.ownDeleted", {
            projects: number.format(deleted.deleted),
            organisations: number.format(deleted.organisations),
          })}
        </p>
      )}
      {data &&
        (data.projects === 0 ? (
          <p className="text-sm text-slate-500">{t("lab.ownNone")}</p>
        ) : (
          <>
            <p className="text-sm text-slate-600">
              {t("lab.ownLine", {
                projects: number.format(data.projects),
                organisations: number.format(data.organisations),
                size: bytes(data.bytes),
                inSession: number.format(data.inSession),
              })}
            </p>
            <table className={`${card} w-full overflow-hidden text-sm`}>
              <thead className="bg-slate-50 text-left text-slate-500">
                <tr>
                  <th className={cell}>{t("lab.organisation")}</th>
                  <th className={cell}>{t("lab.projects")}</th>
                </tr>
              </thead>
              <tbody>
                {data.byOrganisation.map((o) => (
                  <tr key={o.tenantId} className="border-t border-slate-100">
                    <td className={cell}>{o.name}</td>
                    <td className={`${cell} tabular-nums`}>{number.format(o.projects)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {write && (
              <div className="space-y-1">
                <button
                  type="button"
                  className={danger}
                  disabled={busy || data.projects === data.inSession}
                  onClick={() => void remove(data)}
                >
                  {t("lab.ownDelete")}
                </button>
                <p className="text-xs text-slate-500">{t("lab.ownDeleteHint")}</p>
              </div>
            )}
          </>
        ))}
    </>
  );
}
