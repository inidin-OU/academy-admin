"use client";

import { useState, type FormEvent } from "react";
import { Alert, button, field, quiet, Shell, Title, useMay, useData, when } from "@/components/shell";
import { FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { api, ApiError } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";
import { runJob } from "@/lib/jobs";
import { amount, optional } from "@/lib/knowledge";
import { ProviderFields, type Provider } from "./provider-fields";

const load = () => api<{ providers: Provider[] }>("/commons/providers").then((r) => r.providers);

/** A test search through a provider, done by the portal (a platform job); nothing of it is kept. */
interface TestResult {
  ok: boolean;
  error: string | null;
  hits: { title: string; url: string; chars: number }[];
}
function ProviderTest({ id }: { id: string }) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  async function test(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    setProblem(null);
    try {
      setResult((await runJob<{ test: TestResult }>(`/commons/providers/${id}/test`, { query })).result.test);
    } catch (err) {
      setProblem(errorText(err instanceof ApiError ? err.code : "error"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-1">
      <form onSubmit={(e) => void test(e)} className="flex flex-wrap items-end gap-2">
        <input
          className={`${field} w-72`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          minLength={2}
          maxLength={300}
          required
          placeholder={t("knowledge.providers.testQuery")}
          aria-label={t("knowledge.providers.testQuery")}
        />
        <button className={quiet} disabled={busy}>
          {busy ? t("knowledge.providers.testing") : t("knowledge.providers.test")}
        </button>
      </form>
      {problem && (
        <p role="alert" className="text-xs text-red-800">
          {problem}
        </p>
      )}
      {result && !result.ok && (
        <p role="status" className="text-xs text-amber-800">
          {t("knowledge.providers.testFailed", { error: result.error ?? "—" })}
        </p>
      )}
      {result?.ok && (
        <div role="status" className="text-xs text-slate-600">
          <p>{t("knowledge.providers.testHits", { count: result.hits.length })}</p>
          <ul className="list-disc pl-5">
            {result.hits.map((h, i) => (
              <li key={i}>
                {h.title} · <span className="break-all font-mono">{h.url}</span> · {h.chars}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The platform's own knowledge providers by API, with their contracts. */
export default function ProvidersPage() {
  return (
    <Shell>
      <ProvidersBody />
    </Shell>
  );
}

function ProvidersBody() {
  const { data, error, busy, act, reload } = useData(load);
  const write = useMay("commons");
  // "new", or the provider to change.
  const edit = useDialog<Provider | "new">();
  const ask = useConfirm();

  if (!data)
    return (
      <>
        <Title title={t("knowledge.providers.title")} />
        <Alert text={error} />
      </>
    );
  const p = edit.value === "new" ? undefined : (edit.value ?? undefined);
  return (
    <>
      <Title
        title={t("knowledge.providers.title")}
        intro={t("knowledge.providers.intro")}
        actions={
          <button type="button" className={button} disabled={!write || busy} onClick={() => edit.show("new")}>
            + {t("knowledge.providers.add")}
          </button>
        }
      />
      <Alert text={error} />
      {data.length === 0 && <p className="text-sm text-slate-500">{t("knowledge.providers.none")}</p>}
      <div className="space-y-2">
        {data.map((x) => (
          <Fold
            key={x.id}
            id={x.id}
            title={x.name}
            meta={
              <>
                {t(`knowledge.providers.protocols.${x.protocol}`)} · <span className="font-mono">{x.endpoint}</span>
                {" · "}
                <span className="tabular-nums">
                  {t("knowledge.providers.usage", { calls: x.calls, spent: x.spentEur.toFixed(2) })}
                </span>
                {" · "}
                {when(x.updatedAt)}
              </>
            }
            aside={
              <>
                <span
                  className={`rounded px-1.5 py-0.5 text-xs ${x.enabled ? "bg-emerald-100 text-emerald-900" : "bg-slate-100"}`}
                >
                  {t(x.enabled ? "knowledge.providers.on" : "knowledge.providers.off")}
                </span>
                <button type="button" className={quiet} disabled={!write || busy} onClick={() => edit.show(x)}>
                  {t("knowledge.edit")}
                </button>
                <button
                  type="button"
                  className={quiet}
                  disabled={!write || busy}
                  onClick={() =>
                    void (async () => {
                      if (
                        await ask.confirm({
                          title: t("knowledge.remove"),
                          body: t("knowledge.providers.removeConfirm", { name: x.name }),
                          confirmLabel: t("knowledge.remove"),
                          danger: true,
                        })
                      )
                        void act(() => api(`/commons/providers/${x.id}`, undefined, "DELETE"));
                    })()
                  }
                >
                  {t("knowledge.remove")}
                </button>
              </>
            }
          >
            <p className="text-slate-600">{x.rights}</p>
            {write && (
              <Fold title={t("knowledge.providers.test")}>
                <ProviderTest id={x.id} />
              </Fold>
            )}
          </Fold>
        ))}
      </div>
      <FormDialog
        {...edit.props}
        size="lg"
        title={p ? t("knowledge.providers.editTitle", { name: p.name }) : t("knowledge.providers.add")}
        submitLabel={t("knowledge.save")}
        onSubmit={async (f) => {
          const body = providerBody(f);
          if (p) await api(`/commons/providers/${p.id}`, undefined, "PUT", body);
          else await api("/commons/providers", body);
          await reload();
        }}
      >
        {edit.open && <ProviderFields provider={p} />}
      </FormDialog>
      {ask.element}
    </>
  );
}

/** What the API takes, read from the dialog's form. */
function providerBody(f: FormData) {
  const s = (k: string) => String(f.get(k) ?? "").trim();
  const protocol = s("protocol") === "mcp" ? "mcp" : "rest";
  const mapping = {
    resultsPath: s("resultsPath"),
    titlePath: s("titlePath") || "title",
    urlPath: s("urlPath") || "url",
    textPath: s("textPath") || "text",
  };
  const params = Object.fromEntries(
    s("params")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const i = l.indexOf("=");
        return i < 0 ? [l, ""] : [l.slice(0, i).trim(), l.slice(i + 1).trim()];
      }),
  );
  const secret = s("secret");
  return {
    name: s("name"),
    protocol,
    endpoint: s("endpoint"),
    authHeader: optional(f.get("authHeader")),
    ...(f.get("removeSecret") === "on" ? { secret: null } : secret ? { secret } : {}),
    ...(protocol === "rest"
      ? { rest: { ...mapping, method: s("method"), queryParam: s("queryParam") || "q", params } }
      : {
          mcp: {
            ...mapping,
            searchTool: s("searchTool"),
            queryArg: s("queryArg") || "query",
            ...(s("fetchTool") ? { fetchTool: s("fetchTool") } : {}),
            urlArg: s("urlArg") || "url",
          },
        }),
    rights: s("rights"),
    duties: s("duties")
      .split("\n")
      .map((d) => d.trim())
      .filter(Boolean),
    cautions: optional(f.get("cautions")),
    termsUrl: optional(f.get("termsUrl")),
    contract: optional(f.get("contract")),
    trust: s("trust"),
    languages: s("languages")
      .split(",")
      .map((l) => l.trim().toLowerCase())
      .filter(Boolean),
    enabled: f.get("enabled") === "on",
    costPerCall: amount(f.get("costPerCall")) ?? 0,
    monthlyEur: amount(f.get("monthlyEur")),
  };
}
