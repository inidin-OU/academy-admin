"use client";

import { Alert, button, field, heading, quiet, useMay, useData, when } from "@/components/shell";
import { FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { Rows, SummaryRow } from "@/components/parts";
import { Panel } from "@/components/tabs";
import { api } from "@/lib/api";
import { t, type MessageKey } from "@/lib/i18n";

const KINDS = ["livekit", "turn", "ice"] as const;
type Kind = (typeof KINDS)[number];
const STATES = ["active", "draining", "off"] as const;
type State = (typeof STATES)[number];

/** An RTC target as the API lists it (live-rtc.ts): never its secret, only whether it has one. */
export interface RtcTarget {
  id: string;
  kind: Kind;
  name: string;
  urls: string[];
  apiUrl: string | null;
  apiKey: string | null;
  username: string | null;
  hasSecret: boolean;
  deployment: "standalone" | "cluster";
  state: State;
  region: string | null;
  note: string;
  updatedAt: string;
  probe: {
    at: string;
    ok: boolean;
    ms: number | null;
    error: string | null;
    rooms: number | null;
    participants: number | null;
    watched: boolean;
  } | null;
}
interface Targets {
  configured: boolean;
  canSeal: boolean;
  targets: RtcTarget[];
}

const load = () => api<Targets>("/live/rtc-targets");

/** The probe as one badge: reachable, failed, or not watched (no probe for five minutes). */
function ProbeBadge({ target }: { target: RtcTarget }) {
  const p = target.probe;
  if (target.state === "off") return null;
  if (!p || !p.watched)
    return (
      <span className="text-xs text-amber-800">
        {p ? t("live.rtc.unwatched", { at: when(p.at) }) : t("live.rtc.notProbed")}
      </span>
    );
  return p.ok ? (
    <span className="text-xs text-emerald-700" title={when(p.at)}>
      {p.ms === null ? t("live.rtc.reachable") : t("live.rtc.reachableMs", { ms: p.ms })}
    </span>
  ) : (
    <span className="text-xs text-red-700" title={p.error ?? undefined}>
      {t("live.rtc.failed", { error: p.error ?? "—" })}
    </span>
  );
}

/** The media servers, our TURN server and fixed TURN entries the portal's live sessions use. */
export function RtcTargets() {
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("liveServers");
  const edit = useDialog<RtcTarget | Kind>();
  const ask = useConfirm();

  async function state(x: RtcTarget, s: State) {
    if (
      s !== "active" &&
      !(await ask.confirm({
        title: t(`live.rtc.to.${s}`),
        body: t(`live.rtc.confirm.${s}` as MessageKey, { name: x.name }),
        confirmLabel: t(`live.rtc.to.${s}`),
        danger: s === "off",
      }))
    )
      return;
    void act(() => api(`/live/rtc-targets/${x.id}/state`, undefined, "PUT", { state: s }));
  }
  async function remove(x: RtcTarget) {
    if (
      !(await ask.confirm({
        title: t("live.rtc.remove"),
        body: t("live.rtc.removeConfirm", { name: x.name }),
        confirmLabel: t("live.rtc.remove"),
        danger: true,
      }))
    )
      return;
    edit.close();
    void act(() => api(`/live/rtc-targets/${x.id}`, undefined, "DELETE"));
  }

  return (
    <Panel id="rtc">
      <Alert text={error} />
      {data && (
        <>
          <p className="text-sm text-slate-600">
            {data.configured ? t("live.rtc.configured") : t("live.rtc.fallback")}
          </p>
          {!data.canSeal && <Alert text={t("live.rtc.noKey")} />}
          {KINDS.map((k) => (
            <section key={k} className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className={heading}>{t(`live.rtc.kinds.${k}`)}</h2>
                {write && data.canSeal && (
                  <button type="button" className={button} onClick={() => edit.show(k)}>
                    + {t(`live.rtc.add.${k}`)}
                  </button>
                )}
              </div>
              <Rows empty={t(`live.rtc.none.${k}`)}>
                {data.targets
                  .filter((x) => x.kind === k)
                  .map((x) => (
                    <SummaryRow
                      key={x.id}
                      title={x.name}
                      onOpen={() => edit.show(x)}
                      badges={
                        <>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                            {t(`live.rtc.states.${x.state}`)}
                          </span>
                          {x.kind === "livekit" && (
                            <span className="text-xs text-slate-600">{t(`live.rtc.deployments.${x.deployment}`)}</span>
                          )}
                          <ProbeBadge target={x} />
                        </>
                      }
                      meta={
                        <>
                          <span className="font-mono break-all">{x.urls.join(", ")}</span>
                          {x.region && ` · ${x.region}`}
                          {x.kind === "livekit" && x.probe?.watched && x.probe.ok && (
                            <span className="block tabular-nums">
                              {t("live.rtc.load", {
                                rooms: x.probe.rooms ?? 0,
                                participants: x.probe.participants ?? 0,
                              })}
                            </span>
                          )}
                          {x.note && <span className="block">{x.note}</span>}
                        </>
                      }
                      aside={
                        write && (
                          <>
                            {STATES.filter((s) => s !== x.state).map((s) => (
                              <button
                                key={s}
                                type="button"
                                className={quiet}
                                disabled={busy}
                                onClick={() => void state(x, s)}
                              >
                                {t(`live.rtc.to.${s}`)}
                              </button>
                            ))}
                          </>
                        )
                      }
                    />
                  ))}
              </Rows>
            </section>
          ))}
        </>
      )}
      <TargetDialog edit={edit} write={write} onSaved={reload} onRemove={(x) => void remove(x)} />
      {ask.element}
    </Panel>
  );
}

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** What the dialog sends: a secret only when one was typed (else the saved one stays). */
function bodyOf(f: FormData, kind: Kind, x: RtcTarget | null) {
  const secret = text(f, "secret");
  const where =
    kind === "livekit"
      ? {
          url: text(f, "url"),
          apiUrl: text(f, "apiUrl") || null,
          apiKey: text(f, "apiKey"),
          deployment: text(f, "deployment") === "cluster" ? "cluster" : "standalone",
        }
      : {
          urls: text(f, "urls")
            .split(/[\s,]+/)
            .filter(Boolean),
          ...(kind === "ice" ? { username: text(f, "username") || null } : {}),
        };
  return {
    kind,
    name: text(f, "name"),
    state: x?.state ?? "active",
    region: text(f, "region") || null,
    note: text(f, "note"),
    ...where,
    ...(secret ? { secret } : {}),
  };
}

/** A media server's own fields: where browsers connect, its server API, its key and how it is run. */
function LiveKitFields({ x }: { x: RtcTarget | null }) {
  return (
    <>
      <label className="grid gap-1 sm:col-span-2">
        {t("live.rtc.url")}
        <input className={field} name="url" required placeholder="wss://rtc.example.com" defaultValue={x?.urls[0]} />
      </label>
      <label className="grid gap-1 sm:col-span-2">
        {t("live.rtc.apiUrl")}
        <input className={field} name="apiUrl" placeholder="http://10.0.0.5:7880" defaultValue={x?.apiUrl ?? ""} />
      </label>
      <label className="grid gap-1">
        {t("live.rtc.apiKey")}
        <input className={field} name="apiKey" required defaultValue={x?.apiKey ?? ""} autoComplete="off" />
      </label>
      <label className="grid gap-1">
        {t("live.rtc.deployment")}
        <select className={field} name="deployment" defaultValue={x?.deployment ?? "standalone"}>
          <option value="standalone">{t("live.rtc.deployments.standalone")}</option>
          <option value="cluster">{t("live.rtc.deployments.cluster")}</option>
        </select>
      </label>
    </>
  );
}

/** A TURN server's or entry's addresses, and an entry's user name. */
function TurnFields({ x, kind }: { x: RtcTarget | null; kind: Kind }) {
  return (
    <>
      <label className="grid gap-1 sm:col-span-2">
        {t("live.rtc.urls")}
        <input
          className={field}
          name="urls"
          required
          placeholder="turns:turn.example.com:5349, turn:turn.example.com:3478?transport=udp"
          defaultValue={x?.urls.join(", ")}
        />
      </label>
      {kind === "ice" && (
        <label className="grid gap-1">
          {t("live.rtc.username")}
          <input className={field} name="username" defaultValue={x?.username ?? ""} autoComplete="off" />
        </label>
      )}
    </>
  );
}

/** What the dialog shows: a saved target, or the kind of a new one; and the target it may remove (only when off). */
function opened(value: RtcTarget | Kind | null | undefined, write: boolean) {
  const x = typeof value === "object" ? value : null;
  const kind: Kind = x?.kind ?? (typeof value === "string" ? value : "livekit");
  return { x, kind, removable: x && write && x.state === "off" ? x : null };
}

function TargetDialog({
  edit,
  write,
  onSaved,
  onRemove,
}: {
  edit: ReturnType<typeof useDialog<RtcTarget | Kind>>;
  write: boolean;
  onSaved: () => Promise<unknown>;
  onRemove: (x: RtcTarget) => void;
}) {
  const { x, kind, removable } = opened(edit.value, write);
  return (
    <FormDialog
      {...edit.props}
      size="lg"
      title={x ? t("live.rtc.editTitle", { name: x.name }) : t(`live.rtc.add.${kind}`)}
      submitLabel={x ? t("live.rtc.save") : t("live.rtc.addAction")}
      disabled={!write}
      footerStart={
        removable && (
          <button type="button" className={quiet} onClick={() => onRemove(removable)}>
            {t("live.rtc.remove")}
          </button>
        )
      }
      onSubmit={async (f) => {
        const body = bodyOf(f, kind, x);
        await (x ? api(`/live/rtc-targets/${x.id}`, undefined, "PUT", body) : api("/live/rtc-targets", body));
        await onSaved();
      }}
    >
      {edit.open && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            {t("live.rtc.name")}
            <input className={field} name="name" required pattern="[a-z0-9][a-z0-9-]{0,39}" defaultValue={x?.name} />
          </label>
          <label className="grid gap-1">
            {t("live.rtc.region")}
            <input className={field} name="region" pattern="[a-z0-9-]{1,40}" defaultValue={x?.region ?? ""} />
          </label>
          {kind === "livekit" ? <LiveKitFields x={x} /> : <TurnFields x={x} kind={kind} />}
          <label className="grid gap-1 sm:col-span-2">
            {t(`live.rtc.secret.${kind}`)}
            <input
              className={field}
              name="secret"
              type="password"
              required={!x && kind !== "ice"}
              placeholder={x?.hasSecret ? t("live.rtc.secretKept") : undefined}
              autoComplete="new-password"
            />
          </label>
          <label className="grid gap-1 sm:col-span-2">
            {t("live.rtc.note")}
            <input className={field} name="note" maxLength={500} defaultValue={x?.note ?? ""} />
          </label>
        </div>
      )}
    </FormDialog>
  );
}
