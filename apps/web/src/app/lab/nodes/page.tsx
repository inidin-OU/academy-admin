"use client";

/** Lab nodes, customer orders and pending join requests. */

import Link from "next/link";
import { useCallback, useState } from "react";
import { Alert, button, card, heading, number, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { useConfirm, useDialog } from "@/components/dialog";
import { Count, ListToolbar, More, Rows, SummaryRow } from "@/components/parts";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { money } from "@/lib/finance";
import { t, type MessageKey } from "@/lib/i18n";
import { JoinDialog, NodeImages, type Node } from "./node-images";
import { NodeLive } from "./node-live";
import { PoolRow, type PoolStats } from "./pool-row";

type Pool = { id: string; name: string } | null;
interface Join {
  id: string;
  name: string;
  pool: Pool;
  expiresAt: string;
}
/** A lab node an organisation ordered as an add-on (the portal's ADR 0415). */
interface Ordered {
  id: string;
  organisation: { id: string; name: string } | null;
  unitCents: number;
  interval: "month" | "year";
  currency: string;
  ticket: { id: string; number: string | null } | null;
  requestedAt: string;
  endedAt: string | null;
  node: { id: string; name: string; status: string } | null;
}
/** How new nodes reach the portal (ADR 0213 and its addendum): its door in our private network, a self-hoster's tunnel, or not yet. */
type Way = "internal" | "wireguard" | null;
interface Joins {
  way: Way;
  door: string | null;
  joins: Join[];
}
/** Lab nodes given with a plan set by hand (organisation_plans.addons): they need servers in the organisation's pool too. */
interface Given {
  organisation: { id: string; name: string };
  plan: string;
  until: string | null;
  quantity: number;
  bought: number;
  poolNodes: number;
  missing: number;
}
interface Lab {
  nodes: Node[];
  pools: PoolStats[];
  way: Way;
  joins: Join[];
  ordered: { available: boolean; requested: Ordered[]; ended: Ordered[]; given: Given[] };
}
const RANGES = ["24h", "7d", "30d", "13m"] as const;
const TABS = ["nodes", "ordered", "joins"] as const;

const load = async (): Promise<Lab> => {
  const [n, p, j, o] = await Promise.all([
    api<{ nodes: Node[] }>("/lab/nodes"),
    api<{ pools: PoolStats[] }>("/lab/pools"),
    api<Joins>("/lab/joins"),
    api<Lab["ordered"]>("/lab/ordered-nodes"),
  ]);
  return { nodes: n.nodes, pools: p.pools, way: j.way, joins: j.joins, ordered: o };
};
const dash = (v: number | null) => (v === null ? "—" : number.format(v));

/** Adding a node, where the nodes are (the pairing pop-up of the Joins tab); a note while the portal has no door. */
function AddNode({ way, onAdd, disabled }: { way: unknown; onAdd: () => void; disabled: boolean }) {
  if (!way) return <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{t("lab.wayOff")}</p>;
  return <ListToolbar add={{ label: t("lab.newJoin"), onClick: onAdd, disabled }} />;
}

/**
 * The lab's nodes and pools, the nodes organisations ordered, and the joins for new remote servers, each
 * a tab. A new node pairs in a pop-up (a tunnel's join shows its command once there). Images are Lab → Images.
 */
export default function LabNodesPage() {
  return (
    <Shell>
      <NodesBody />
    </Shell>
  );
}

function NodesBody() {
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("labNodes");
  const [tab, setTab] = useTab(TABS);
  const [open, setOpen] = useState<string | null>(null);
  const join = useDialog();
  const ask = useConfirm();

  async function status(n: Node, s: Node["status"]) {
    if (
      s === "removed" &&
      !(await ask.confirm({
        title: t("lab.remove"),
        body: t("lab.removeConfirm", { name: n.name }),
        danger: true,
        confirmLabel: t("lab.remove"),
      }))
    )
      return;
    void act(() => api(`/lab/nodes/${n.id}/status`, undefined, "PUT", { status: s }));
  }

  if (!data)
    return (
      <>
        <Title title={t("lab.nodesTitle")} />
        <Alert text={error} />
      </>
    );
  const poolName = (p: Pool) => p?.name ?? t("lab.sharedPool");
  const tabs: readonly (typeof TABS)[number][] = data.ordered.available ? TABS : TABS.filter((k) => k !== "ordered");
  const shown = tabs.includes(tab) ? tab : "nodes";
  const down = data.nodes.filter((n) => n.status !== "removed" && !n.up).length;
  return (
    <>
      <Title title={t("lab.nodesTitle")} intro={t("lab.nodesIntro")} />
      <Alert text={error} />

      <Tabs
        tabs={tabs}
        value={shown}
        onPick={setTab}
        label={(k) => t(`lab.tabs.${k}`)}
        badge={(k) =>
          k === "nodes" ? (
            <Count n={data.nodes.length} warn={down > 0} />
          ) : k === "ordered" ? (
            <Count
              n={
                data.ordered.requested.length +
                data.ordered.ended.length +
                data.ordered.given.filter((g) => g.missing > 0).length
              }
              warn
            />
          ) : (
            <Count n={data.joins.length} />
          )
        }
      />

      {shown === "nodes" && (
        <Panel id="nodes">
          <section>
            <h2 className={heading}>{t("lab.pools")}</h2>
            <Rows>
              {data.pools.map((p) => (
                <PoolRow key={p.pool?.id ?? "shared"} p={p} name={poolName(p.pool)} />
              ))}
            </Rows>
          </section>

          <section>
            <h2 className={heading}>{t("lab.nodes")}</h2>
            <AddNode way={data.way} onAdd={() => join.show()} disabled={!write || busy} />
            {data.nodes.some((n) => n.tunnelRejoin) && (
              <p className="my-2 rounded border border-red-200 bg-red-50 p-2 text-sm text-red-900">
                {t("lab.tunnelRejoinNote", { count: data.nodes.filter((n) => n.tunnelRejoin).length })}
              </p>
            )}
            <Rows empty={t("lab.noNodes")}>
              {data.nodes.map((n) => (
                <SummaryRow
                  key={n.id}
                  title={n.name}
                  selected={open === n.id}
                  badges={
                    <>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                        {t(`lab.statuses.${n.status}` as MessageKey)}
                      </span>
                      <span className={`text-xs ${n.up ? "text-emerald-700" : "text-amber-800"}`}>
                        {n.up
                          ? t("lab.up")
                          : n.lastSeenAt
                            ? t("lab.downSince", { at: when(n.lastSeenAt) })
                            : t("lab.neverSeen")}
                      </span>
                      {n.tunnelRejoin && (
                        <span className="rounded bg-red-50 px-1.5 py-0.5 text-xs font-semibold text-red-800">
                          {t("lab.tunnelRejoin")}
                        </span>
                      )}
                    </>
                  }
                  meta={
                    <>
                      {poolName(n.pool)}
                      {n.availabilityPct !== null && ` · ${t("lab.availability", { pct: n.availabilityPct })}`}
                      <span className="block tabular-nums">
                        {t("lab.nodeLine", {
                          cpus: dash(n.cpus),
                          load: dash(n.load1),
                          mem: dash(n.memUsedPct),
                          disk: dash(n.diskUsedPct),
                          sessions: n.sessions,
                          images: n.images,
                          wanted: n.imagesWanted,
                        })}
                        {n.version && ` · ${n.version}`}
                        {n.tunnelIp && ` · ${n.tunnelIp}`}
                      </span>
                      <span className="block">
                        {n.sandbox ? (
                          <>
                            {t(`lab.sandbox.runtime.${n.sandbox.runtime}` as MessageKey)}
                            {n.sandbox.gvisor && ` · ${t("lab.sandbox.gvisor", { release: n.sandbox.gvisor })}`}
                          </>
                        ) : n.remote ? (
                          t("lab.sandbox.noReport")
                        ) : (
                          t("lab.sandbox.local")
                        )}
                      </span>
                    </>
                  }
                  aside={
                    <>
                      <button
                        type="button"
                        className={quiet}
                        aria-expanded={open === n.id}
                        onClick={() => setOpen(open === n.id ? null : n.id)}
                      >
                        {t("lab.history")}
                      </button>
                      {n.status === "active" ? (
                        <button
                          type="button"
                          className={quiet}
                          disabled={!write || busy}
                          onClick={() => void status(n, "draining")}
                        >
                          {t("lab.drain")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={quiet}
                          disabled={!write || busy}
                          onClick={() => void status(n, "active")}
                        >
                          {t("lab.activate")}
                        </button>
                      )}
                      <button
                        type="button"
                        className={quiet}
                        disabled={!write || busy}
                        onClick={() => void status(n, "removed")}
                      >
                        {t("lab.remove")}
                      </button>
                    </>
                  }
                >
                  {open === n.id && (
                    <>
                      <NodeLive n={n} reload={reload} />
                      <NodeImages n={n} />
                      <History id={n.id} />
                    </>
                  )}
                </SummaryRow>
              ))}
            </Rows>
          </section>
        </Panel>
      )}

      {shown === "ordered" && orderedNodesPanel(data)}

      {shown === "joins" && (
        <Panel id="joins">
          <h2 className={`${heading} mb-0`}>{t("lab.joins")}</h2>
          <More text={t("lab.joinsHint")} />
          <AddNode way={data.way} onAdd={() => join.show()} disabled={!write || busy} />
          <Rows empty={t("lab.noJoins")}>
            {data.joins.map((j) => (
              <SummaryRow
                key={j.id}
                title={j.name}
                meta={`${poolName(j.pool)} · ${t("lab.expires", { at: when(j.expiresAt) })}`}
                aside={
                  <button
                    type="button"
                    className={quiet}
                    disabled={!write || busy}
                    onClick={() => void act(() => api(`/lab/joins/${j.id}`, undefined, "DELETE"))}
                  >
                    {t("lab.revoke")}
                  </button>
                }
              />
            ))}
          </Rows>
        </Panel>
      )}

      <JoinDialog dialog={join.props} write={write} reload={reload} way={data.way} />
      {ask.element}
    </>
  );
}

interface Point {
  at: string;
  load1: number;
  memUsedPct: number;
  diskUsedPct: number | null;
  sessions: number;
}

function orderedNodesPanel(data: Lab) {
  return (
    <Panel id="ordered">
      <section className={`${card} space-y-3 px-4 py-3 text-sm`}>
        <h2 className={heading}>{t("lab.ordered.title")}</h2>
        <More text={t("lab.ordered.hint")} className="text-slate-500" />
        {data.ordered.requested.length === 0 ? (
          <p className="text-slate-500">{t("lab.ordered.none")}</p>
        ) : (
          <ul className="space-y-2">
            {data.ordered.requested.map((o) => (
              <li key={o.id} className="space-y-0.5">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-medium">{o.organisation?.name ?? "—"}</span>
                  <span className="text-slate-600">{t("lab.ordered.at", { at: when(o.requestedAt) })}</span>
                  <span className="tabular-nums">
                    {t(o.interval === "year" ? "lab.ordered.perYear" : "lab.ordered.perMonth", {
                      price: money(o.unitCents, o.currency),
                    })}
                  </span>
                  {o.ticket && (
                    <Link className="text-brand-600 hover:underline" href={`/tickets/${o.ticket.id}`}>
                      {t("lab.ordered.ticket", { number: o.ticket.number ?? "" })}
                    </Link>
                  )}
                </div>
                <p className="text-xs text-slate-500">
                  {t("lab.ordered.joinHint", { organisation: o.organisation?.name ?? "—" })}
                </p>
              </li>
            ))}
          </ul>
        )}
        {data.ordered.given.length > 0 && (
          <div className="space-y-1">
            <h3 className="font-medium">{t("lab.ordered.givenTitle")}</h3>
            <p className="text-xs text-slate-500">{t("lab.ordered.givenHint")}</p>
            <ul className="space-y-1">
              {data.ordered.given.map((g) => (
                <li key={g.organisation.id} className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-medium">{g.organisation.name || "—"}</span>
                  <span>
                    {t("lab.ordered.givenCount", { given: g.quantity, bought: g.bought, nodes: g.poolNodes })}
                  </span>
                  {g.until && <span className="text-slate-600">{t("lab.ordered.givenUntil", { until: g.until })}</span>}
                  <span
                    className={`rounded px-1.5 py-0.5 text-xs ${g.missing > 0 ? "bg-amber-100 text-amber-900" : "bg-slate-100"}`}
                  >
                    {g.missing > 0 ? t("lab.ordered.givenMissing", { n: g.missing }) : t("lab.ordered.givenComplete")}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {data.ordered.ended.length > 0 && (
          <div className="space-y-1">
            <h3 className="font-medium">{t("lab.ordered.endedTitle")}</h3>
            <p className="text-xs text-slate-500">{t("lab.ordered.endedHint")}</p>
            <ul className="space-y-1">
              {data.ordered.ended.map((o) => (
                <li key={o.id} className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-medium">{o.organisation?.name ?? "—"}</span>
                  <span>{o.node?.name}</span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                    {t(`lab.statuses.${o.node?.status ?? "active"}` as MessageKey)}
                  </span>
                  <span className="text-slate-600">{t("lab.ordered.ended", { at: when(o.endedAt) })}</span>
                  {o.ticket && (
                    <Link className="text-brand-600 hover:underline" href={`/tickets/${o.ticket.id}`}>
                      {t("lab.ordered.ticket", { number: o.ticket.number ?? "" })}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </Panel>
  );
}

function History({ id }: { id: string }) {
  const [range, setRange] = useState<(typeof RANGES)[number]>("24h");
  const fetchHistory = useCallback(
    () => api<{ points: Point[] }>(`/lab/nodes/${id}/history?range=${range}`),
    [id, range],
  );
  const { data, error } = useData(fetchHistory);
  // Every point would be too many for a table: an even pick of at most 48.
  const points = data
    ? data.points.filter((_, i, all) => all.length <= 48 || i % Math.ceil(all.length / 48) === 0)
    : [];
  const cell = "px-3 py-1";
  return (
    <div className="space-y-2 border-t border-slate-100 pt-3">
      <Alert text={error} />
      <div className="flex gap-1">
        {RANGES.map((r) => (
          <button key={r} type="button" className={r === range ? button : quiet} onClick={() => setRange(r)}>
            {t(`lab.ranges.${r}` as MessageKey)}
          </button>
        ))}
      </div>
      {data &&
        (points.length === 0 ? (
          <p className="text-slate-500">{t("lab.noHistory")}</p>
        ) : (
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-xs tabular-nums">
              <thead className="text-left text-slate-500">
                <tr>
                  <th className={cell}>{t("lab.historyHead.at")}</th>
                  <th className={cell}>{t("lab.historyHead.load")}</th>
                  <th className={cell}>{t("lab.historyHead.memory")}</th>
                  <th className={cell}>{t("lab.historyHead.disk")}</th>
                  <th className={cell}>{t("lab.historyHead.sessions")}</th>
                </tr>
              </thead>
              <tbody>
                {points.map((p) => (
                  <tr key={p.at} className="border-t border-slate-100">
                    <td className={cell}>{when(p.at)}</td>
                    <td className={cell}>{p.load1}</td>
                    <td className={cell}>{p.memUsedPct}</td>
                    <td className={cell}>{p.diskUsedPct ?? "—"}</td>
                    <td className={cell}>{p.sessions}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </div>
  );
}
