"use client";

import Link from "next/link";
import { useCallback, useState, type FormEvent } from "react";
import { FormDialog, useDialog } from "@/components/dialog";
import { More } from "@/components/parts";
import { Alert, button, card, field, number, Shell, Title, useMay, useData } from "@/components/shell";
import { Panel, Tabs, useTab } from "@/components/tabs";
import { api } from "@/lib/api";
import { follow, type Job } from "@/lib/jobs";
import { t, type MessageKey } from "@/lib/i18n";
import { AgentKitLimits } from "./agent-kit-limits";
import { Defaults } from "./defaults";
import { SignInApps } from "./sign-in-apps";
import { SourceAgent } from "./source-agent";

interface Settings {
  signupOrganisations: boolean;
  signupStudents: boolean;
  betaMode: boolean;
  magicLink: boolean;
  passkeys: boolean;
  oauth: { google: boolean; microsoft: boolean; github: boolean };
  twoFactorForAdmins: boolean;
  orgSignIn: boolean;
  minorAssessment: boolean;
  lmsGuestLimits: GuestLimits;
}
interface GuestLimits {
  aiRequests: number;
  voiceMinutes: number;
}
const GUEST_LIMITS = ["aiRequests", "voiceMinutes"] as const;
type Flag = Exclude<keyof Settings, "oauth" | "lmsGuestLimits">;
const GROUPS: { key: string; flags: (Flag | `oauth.${keyof Settings["oauth"]}`)[] }[] = [
  { key: "signup", flags: ["signupOrganisations", "signupStudents", "betaMode"] },
  { key: "signIn", flags: ["magicLink", "passkeys", "oauth.google", "oauth.microsoft", "oauth.github", "orgSignIn"] },
  { key: "safety", flags: ["twoFactorForAdmins", "minorAssessment"] },
];
const load = () => api<{ settings: Settings; defaults: { lmsGuestLimits: GuestLimits } }>("/settings");
const TABS = ["access", "safety", "defaults", "files", "factory"] as const;
const TAB_GROUPS: Record<"access" | "safety", string[]> = { access: ["signup", "signIn"], safety: ["safety"] };

/**
 * The portal's switches: who may sign up, how people sign in, what it asks for safety, what knowledge
 * files may be and how the course factory works; each a tab (the address keeps it: /settings#files).
 */
export default function SettingsPage() {
  return (
    <Shell>
      <SettingsBody />
    </Shell>
  );
}

function SettingsBody() {
  const { data: loaded, error, busy, act } = useData(load);
  const data = loaded?.settings;
  const write = useMay("settings");
  const [tab, setTab] = useTab(TABS);
  const value = (s: Settings, f: string) =>
    f.startsWith("oauth.") ? s.oauth[f.slice(6) as keyof Settings["oauth"]] : s[f as Flag];
  const change = (f: string, on: boolean) =>
    act(() =>
      api("/settings", undefined, "PUT", f.startsWith("oauth.") ? { oauth: { [f.slice(6)]: on } } : { [f]: on }),
    );

  return (
    <>
      <Title title={t("settings.title")} intro={t("settings.intro")} />
      <Alert text={error} />
      <Tabs tabs={TABS} value={tab} onPick={setTab} label={(k) => t(`settings.tabs.${k}`)} />
      {(tab === "access" || tab === "safety") && (
        <Panel id={tab}>
          {data &&
            GROUPS.filter((g) => TAB_GROUPS[tab].includes(g.key)).map((g) => (
              <section key={g.key} className={`${card} px-4 py-3`}>
                <h2 className="mb-2 font-semibold">{t(`settings.groups.${g.key}` as MessageKey)}</h2>
                <ul className="space-y-2 text-sm">
                  {g.flags.map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <input
                        id={`setting-${f}`}
                        type="checkbox"
                        className="mt-1"
                        checked={value(data, f)}
                        disabled={!write || busy}
                        onChange={(e) => void change(f, e.target.checked)}
                      />
                      <div className="min-w-0">
                        <label htmlFor={`setting-${f}`} className="font-medium">
                          {t(`settings.flags.${f.replace(".", "_")}.label` as MessageKey)}
                        </label>
                        <More text={t(`settings.flags.${f.replace(".", "_")}.hint` as MessageKey)} />
                        {data.betaMode &&
                          (f === "signupOrganisations" || f === "signupStudents") &&
                          !value(data, f) && <span className="block text-amber-700">{t("settings.betaOpens")}</span>}
                        {f === "betaMode" && (
                          <Link className="block text-brand-600 hover:underline" href="/beta-codes">
                            {t("pages.betaCodes")} →
                          </Link>
                        )}
                        {f === "betaMode" && (
                          <Link className="block text-brand-600 hover:underline" href="/beta-applications">
                            {t("pages.betaApplications")} →
                          </Link>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          {tab === "safety" && loaded && (
            <section className={`${card} px-4 py-3`}>
              <h2 className="mb-1 font-semibold">{t("settings.lmsGuests.title")}</h2>
              <More text={t("settings.lmsGuests.intro")} className="mb-3 text-sm text-slate-500" />
              <form
                className="grid gap-3 text-sm sm:grid-cols-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void act(() =>
                    api("/settings", undefined, "PUT", {
                      lmsGuestLimits: Object.fromEntries(GUEST_LIMITS.map((k) => [k, Number(f.get(k))])),
                    }),
                  );
                }}
              >
                {GUEST_LIMITS.map((k) => (
                  <label key={k} className="flex flex-col gap-1">
                    <span className="font-medium">{t(`settings.lmsGuests.${k}.label` as MessageKey)}</span>
                    <input
                      className={field}
                      type="number"
                      name={k}
                      min={0}
                      max={10000}
                      step={1}
                      required
                      defaultValue={loaded.settings.lmsGuestLimits[k]}
                      disabled={!write || busy}
                    />
                    <span className="text-slate-500">
                      {t(`settings.lmsGuests.${k}.hint` as MessageKey)}{" "}
                      {t("settings.files.defaults", { value: number.format(loaded.defaults.lmsGuestLimits[k]) })}
                    </span>
                  </label>
                ))}
                {write && (
                  <div className="sm:col-span-2">
                    <button className={button} disabled={busy}>
                      {t("settings.lmsGuests.save")}
                    </button>
                  </div>
                )}
              </form>
            </section>
          )}
          {tab === "safety" && loaded && <LtiToolKey write={write} />}
          {tab === "access" && <SignInApps />}
        </Panel>
      )}
      {tab === "defaults" && (
        <Panel id="defaults">
          <Defaults />
        </Panel>
      )}
      {tab === "files" && (
        <Panel id="files">
          <KnowledgeFiles />
        </Panel>
      )}
      {tab === "factory" && (
        <Panel id="factory">
          <CourseFactory />
          <AgentKitLimits />
          <SourceAgent />
        </Panel>
      )}
    </>
  );
}

interface FileLimits {
  maxFileMb: number;
  maxUnpackedMb: number;
  maxEntries: number;
  maxImageMegapixels: number;
  maxPictures: number;
  maxMediaMinutes: number;
  maxBatchFiles: number;
  maxBatchMb: number;
  maxTextMb: number;
  maxOfficeMb: number;
  maxPdfMb: number;
  maxPdfPages: number;
  largeFileMb: number;
  maxUnpackedTableMb: number;
  vectorRowsPerSheet: number;
  maxRowsPerSheet: number;
  scanBlockMb: number;
}
const LIMITS = [
  "maxFileMb",
  "maxUnpackedMb",
  "maxEntries",
  "maxImageMegapixels",
  "maxPictures",
  "maxMediaMinutes",
  "maxBatchFiles",
  "maxBatchMb",
  "maxTextMb",
  "maxOfficeMb",
  "maxPdfMb",
  "maxPdfPages",
  "largeFileMb",
  "maxUnpackedTableMb",
  "vectorRowsPerSheet",
  "maxRowsPerSheet",
  "scanBlockMb",
] as const;

/** What files of organisations' knowledge sources may be before the portal reads them (portal ADR 0393). */
function KnowledgeFiles() {
  const load = useCallback(() => api<{ limits: FileLimits; defaults: FileLimits }>("/settings/knowledge-files"), []);
  const { data, error, busy, act } = useData(load);
  const write = useMay("settings");

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void act(() =>
      api("/settings/knowledge-files", undefined, "PUT", Object.fromEntries(LIMITS.map((k) => [k, Number(f.get(k))]))),
    );
  }

  return (
    <section className={`${card} px-4 py-3`}>
      <h2 className="mb-1 font-semibold">{t("settings.files.title")}</h2>
      <More text={t("settings.files.intro")} className="mb-3 text-sm text-slate-500" />
      <Alert text={error} />
      {data && (
        <form className="grid gap-3 text-sm sm:grid-cols-2" onSubmit={save}>
          {LIMITS.map((k) => (
            <label key={k} className="flex flex-col gap-1">
              <span className="font-medium">{t(`settings.files.${k}.label` as MessageKey)}</span>
              <input
                className={field}
                type="number"
                name={k}
                min={k === "maxPictures" || k === "vectorRowsPerSheet" ? 0 : 1}
                step={1}
                required
                defaultValue={data.limits[k]}
                disabled={!write || busy}
              />
              <span className="text-slate-500">
                {t(`settings.files.${k}.hint` as MessageKey)}{" "}
                {t("settings.files.defaults", { value: number.format(data.defaults[k]) })}
              </span>
            </label>
          ))}
          {write && (
            <div className="sm:col-span-2">
              <button className={button} disabled={busy}>
                {t("settings.files.save")}
              </button>
            </div>
          )}
        </form>
      )}
    </section>
  );
}

type Consensus = { voters: number; agree: number; search: boolean };

/** How many jobs of the course factory run at once (portal ADR 0397), and how it proves a statement without a source (portal ADR 0420). */
function CourseFactory() {
  const load = useCallback(
    () =>
      api<{ factory: { workers: number; consensus: Consensus }; defaults: { workers: number; consensus: Consensus } }>(
        "/settings/course-factory",
      ),
    [],
  );
  const { data, error, busy, act } = useData(load);
  const write = useMay("settings");

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const consensus = {
      voters: Number(f.get("voters")),
      agree: Number(f.get("agree")),
      search: f.get("search") === "on",
    };
    void act(() => api("/settings/course-factory", undefined, "PUT", { workers: Number(f.get("workers")), consensus }));
  }

  return (
    <section className={`${card} px-4 py-3`}>
      <h2 className="mb-1 font-semibold">{t("settings.factory.title")}</h2>
      <More text={t("settings.factory.intro")} className="mb-3 text-sm text-slate-500" />
      <Alert text={error} />
      {data && (
        <form className="grid gap-3 text-sm sm:grid-cols-2" onSubmit={save}>
          <label className="flex flex-col gap-1">
            <span className="font-medium">{t("settings.factory.workers.label")}</span>
            <input
              className={field}
              type="number"
              name="workers"
              min={1}
              max={4}
              step={1}
              required
              defaultValue={data.factory.workers}
              disabled={!write || busy}
            />
            <span className="text-slate-500">
              {t("settings.factory.workers.hint")}{" "}
              {t("settings.files.defaults", { value: number.format(data.defaults.workers) })}
            </span>
          </label>
          <fieldset className="grid gap-3 sm:col-span-2 sm:grid-cols-3">
            <legend className="mb-1 font-medium">{t("settings.factory.consensus.title")}</legend>
            <div className="sm:col-span-3">
              <More text={t("settings.factory.consensus.intro")} className="text-slate-500" />
            </div>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t("settings.factory.consensus.voters")}</span>
              <input
                className={field}
                type="number"
                name="voters"
                min={1}
                max={4}
                step={1}
                required
                defaultValue={data.factory.consensus.voters}
                disabled={!write || busy}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t("settings.factory.consensus.agree")}</span>
              <input
                className={field}
                type="number"
                name="agree"
                min={1}
                max={4}
                step={1}
                required
                defaultValue={data.factory.consensus.agree}
                disabled={!write || busy}
              />
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                name="search"
                defaultChecked={data.factory.consensus.search}
                disabled={!write || busy}
              />
              <span>{t("settings.factory.consensus.search")}</span>
            </label>
            <p className="text-slate-500 sm:col-span-3">
              {t("settings.factory.consensus.hint", {
                voters: data.defaults.consensus.voters,
                agree: data.defaults.consensus.agree,
              })}
            </p>
          </fieldset>
          {write && (
            <div className="sm:col-span-2">
              <button className={button} disabled={busy}>
                {t("settings.factory.save")}
              </button>
            </div>
          )}
        </form>
      )}
    </section>
  );
}

/**
 * The LTI tool's signing key: "Renew" asks the platform job
 * lti_tool_key_rotate after a confirmation, and shows the new key's id and the one before. The old
 * keys stay in the tool's JWKS, so learning platforms that read it keep working.
 */
function LtiToolKey({ write }: { write: boolean }) {
  const dialog = useDialog();
  const [done, setDone] = useState<{ kid: string; previous: string | null; job: string } | null>(null);
  async function rotate() {
    const answer = await api<{ job: Job | { id: string; status: "queued" | "running" } }>("/lti/tool-key/rotate", {
      confirm: true,
    });
    const r = await follow<{ kid: string; previous: string | null }>(answer.job);
    setDone({ kid: r.kid, previous: r.previous ?? null, job: answer.job.id });
    return (
      <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
        {t("settings.ltiKey.done", { kid: r.kid, previous: r.previous ?? "—" })}{" "}
        <Link className="underline" href={`/jobs/${answer.job.id}`}>
          {t("settings.ltiKey.showJob")}
        </Link>
      </p>
    );
  }
  return (
    <section className={`${card} mt-4 px-4 py-3 text-sm`}>
      <h2 className="mb-1 font-semibold">{t("settings.ltiKey.title")}</h2>
      <More text={t("settings.ltiKey.intro")} className="mb-3 text-slate-500" />
      {done && (
        <p role="status" className="mb-2 text-slate-700">
          {t("settings.ltiKey.done", { kid: done.kid, previous: done.previous ?? "—" })}{" "}
          <Link className="text-brand-600 underline" href={`/jobs/${done.job}`}>
            {t("settings.ltiKey.showJob")}
          </Link>
        </p>
      )}
      {write && (
        <button type="button" className={button} onClick={() => dialog.show()}>
          {t("settings.ltiKey.renew")}
        </button>
      )}
      <FormDialog
        open={dialog.open}
        onClose={dialog.close}
        title={t("settings.ltiKey.confirmTitle")}
        size="sm"
        submitLabel={t("settings.ltiKey.renew")}
        onSubmit={rotate}
      >
        <p className="text-slate-700">{t("settings.ltiKey.confirmHint")}</p>
      </FormDialog>
    </section>
  );
}
