"use client";

/** A knowledge provider's form, the types it edits, and its parts. */
import { useState, type ReactNode } from "react";
import { field } from "@/components/shell";
import { t } from "@/lib/i18n";
import { TRUSTS } from "@/lib/knowledge";

export interface Mapping {
  resultsPath: string;
  titlePath: string;
  urlPath: string;
  textPath: string;
}
export interface Provider {
  id: string;
  name: string;
  protocol: "rest" | "mcp";
  endpoint: string;
  authHeader: string | null;
  hasSecret: boolean;
  rest: (Mapping & { method: "GET" | "POST"; queryParam: string; params: Record<string, string> }) | null;
  mcp: (Mapping & { searchTool: string; queryArg: string; fetchTool?: string; urlArg: string }) | null;
  rights: string;
  duties: string[];
  cautions: string | null;
  termsUrl: string | null;
  contract: string | null;
  trust: string;
  languages: string[];
  enabled: boolean;
  costPerCall: number;
  monthlyEur: number | null;
  calls: number;
  spentEur: number;
  updatedAt: string;
}

const label = "grid gap-1";
const hint = "text-slate-500";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-3 rounded-xl border border-slate-200 px-3 pt-1 pb-3 sm:grid-cols-2">
      <legend className="px-1 text-sm font-semibold text-slate-900">{title}</legend>
      {children}
    </fieldset>
  );
}

/**
 * A REST interface: method, the query's parameter and fixed parameters. Called as a function, not
 * rendered as a component: switching the protocol keeps the inputs in place, as one form always did.
 */
function restFields(p: Provider | undefined) {
  return (
    <>
      <label className={label}>
        {t("knowledge.providers.method")}
        <select className={field} name="method" defaultValue={p?.rest?.method ?? "GET"}>
          <option>GET</option>
          <option>POST</option>
        </select>
      </label>
      <label className={label}>
        {t("knowledge.providers.queryParam")}
        <input className={field} name="queryParam" maxLength={60} defaultValue={p?.rest?.queryParam ?? "q"} />
      </label>
      <label className={`${label} sm:col-span-2`}>
        {t("knowledge.providers.params")}
        <textarea
          className={field}
          name="params"
          rows={2}
          defaultValue={Object.entries(p?.rest?.params ?? {})
            .map(([k, v]) => `${k}=${v}`)
            .join("\n")}
        />
        <span className={hint}>{t("knowledge.providers.paramsHint")}</span>
      </label>
    </>
  );
}

/** An MCP server: the search tool and its argument, the fetch tool and its argument. Called as a function, as restFields. */
function mcpFields(p: Provider | undefined) {
  return (
    <>
      <label className={label}>
        {t("knowledge.providers.searchTool")}
        <input className={field} name="searchTool" required maxLength={100} defaultValue={p?.mcp?.searchTool} />
      </label>
      <label className={label}>
        {t("knowledge.providers.queryArg")}
        <input className={field} name="queryArg" maxLength={60} defaultValue={p?.mcp?.queryArg ?? "query"} />
      </label>
      <label className={label}>
        {t("knowledge.providers.fetchTool")}
        <input className={field} name="fetchTool" maxLength={100} defaultValue={p?.mcp?.fetchTool ?? ""} />
        <span className={hint}>{t("knowledge.providers.fetchToolHint")}</span>
      </label>
      <label className={label}>
        {t("knowledge.providers.urlArg")}
        <input className={field} name="urlArg" maxLength={60} defaultValue={p?.mcp?.urlArg ?? "url"} />
      </label>
    </>
  );
}

/** How the provider is reached: name, protocol, address, sign-in, and the protocol's own fields. */
function ConnectionSection({ p }: { p?: Provider | undefined }) {
  const [protocol, setProtocol] = useState<"rest" | "mcp">(p?.protocol ?? "rest");
  return (
    <Section title={t("knowledge.providers.sections.connection")}>
      <label className={label}>
        {t("knowledge.providers.name")}
        <input className={field} name="name" required minLength={2} maxLength={120} defaultValue={p?.name} />
      </label>
      <label className={label}>
        {t("knowledge.providers.protocol")}
        <select
          className={field}
          name="protocol"
          value={protocol}
          onChange={(e) => setProtocol(e.target.value as "rest" | "mcp")}
        >
          <option value="rest">{t("knowledge.providers.protocols.rest")}</option>
          <option value="mcp">{t("knowledge.providers.protocols.mcp")}</option>
        </select>
      </label>
      <label className={`${label} sm:col-span-2`}>
        {t("knowledge.providers.endpoint")}
        <input
          className={field}
          name="endpoint"
          type="url"
          required
          pattern="https://.*"
          maxLength={2000}
          defaultValue={p?.endpoint}
        />
      </label>
      <label className={label}>
        {t("knowledge.providers.authHeader")}
        <input className={field} name="authHeader" maxLength={60} defaultValue={p?.authHeader ?? ""} />
        <span className={hint}>{t("knowledge.providers.authHeaderHint")}</span>
      </label>
      <label className={label}>
        {t("knowledge.providers.secret")}
        <input
          className={field}
          name="secret"
          type="password"
          autoComplete="off"
          maxLength={4000}
          placeholder={p?.hasSecret ? t("knowledge.providers.secretKept") : undefined}
        />
        <span className={hint}>
          {t("knowledge.providers.secretHint")}
          {p?.hasSecret && ` ${t("knowledge.providers.secretStored")}`}
        </span>
        {p?.hasSecret && (
          <span className="flex items-center gap-2">
            <input type="checkbox" name="removeSecret" />
            {t("knowledge.providers.removeSecret")}
          </span>
        )}
      </label>
      {protocol === "rest" ? restFields(p) : mcpFields(p)}
    </Section>
  );
}

/** Where the results, titles, addresses and texts are in the provider's answer. */
function MappingSection({ p }: { p?: Provider | undefined }) {
  const map: Partial<Mapping> = p?.rest ?? p?.mcp ?? {};
  return (
    <Section title={t("knowledge.providers.sections.mapping")}>
      <label className={label}>
        {t("knowledge.providers.resultsPath")}
        <input className={field} name="resultsPath" maxLength={200} defaultValue={map.resultsPath ?? ""} />
      </label>
      <label className={label}>
        {t("knowledge.providers.titlePath")}
        <input className={field} name="titlePath" maxLength={200} defaultValue={map.titlePath ?? "title"} />
      </label>
      <label className={label}>
        {t("knowledge.providers.urlPath")}
        <input className={field} name="urlPath" maxLength={200} defaultValue={map.urlPath ?? "url"} />
      </label>
      <label className={label}>
        {t("knowledge.providers.textPath")}
        <input className={field} name="textPath" maxLength={200} defaultValue={map.textPath ?? "text"} />
      </label>
      <p className={`${hint} sm:col-span-2`}>{t("knowledge.providers.pathsHint")}</p>
    </Section>
  );
}

/** The rights and duties of the provider's material, its trust and languages. */
function RightsSection({ p }: { p?: Provider | undefined }) {
  return (
    <Section title={t("knowledge.providers.sections.rights")}>
      <label className={`${label} sm:col-span-2`}>
        {t("knowledge.providers.rights")}
        <textarea
          className={field}
          name="rights"
          rows={2}
          required
          minLength={3}
          maxLength={1000}
          defaultValue={p?.rights}
        />
      </label>
      <label className={label}>
        {t("knowledge.providers.duties")}
        <textarea className={field} name="duties" rows={3} defaultValue={p?.duties.join("\n")} />
        <span className={hint}>{t("knowledge.providers.dutiesHint")}</span>
      </label>
      <label className={label}>
        {t("knowledge.providers.cautions")}
        <textarea className={field} name="cautions" rows={3} maxLength={1000} defaultValue={p?.cautions ?? ""} />
      </label>
      <label className={label}>
        {t("knowledge.providers.termsUrl")}
        <input className={field} name="termsUrl" type="url" maxLength={2000} defaultValue={p?.termsUrl ?? ""} />
      </label>
      <label className={label}>
        {t("knowledge.providers.contract")}
        <textarea className={field} name="contract" rows={2} maxLength={4000} defaultValue={p?.contract ?? ""} />
      </label>
      <label className={label}>
        {t("knowledge.providers.trust")}
        <select className={field} name="trust" defaultValue={p?.trust ?? "expert"}>
          {TRUSTS.map((x) => (
            <option key={x} value={x}>
              {t(`knowledge.trust.${x}`)}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        {t("knowledge.providers.languages")}
        <input className={field} name="languages" defaultValue={p?.languages.join(", ")} />
        <span className={hint}>{t("knowledge.providers.languagesHint")}</span>
      </label>
    </Section>
  );
}

/** What a call costs, the monthly limit, and whether it is on. */
function CostsSection({ p }: { p?: Provider | undefined }) {
  return (
    <Section title={t("knowledge.providers.sections.costs")}>
      <label className={label}>
        {t("knowledge.providers.costPerCall")}
        <input
          className={`${field} w-32`}
          name="costPerCall"
          type="number"
          min={0}
          max={100}
          step="0.0001"
          defaultValue={p?.costPerCall ?? 0}
        />
      </label>
      <label className={label}>
        {t("knowledge.providers.monthlyEur")}
        <input
          className={`${field} w-32`}
          name="monthlyEur"
          type="number"
          min={0}
          max={100000}
          step="0.01"
          defaultValue={p?.monthlyEur ?? ""}
        />
        <span className={hint}>{t("knowledge.providers.monthlyHint")}</span>
      </label>
      <label className="flex items-center gap-2 sm:col-span-2">
        <input type="checkbox" name="enabled" defaultChecked={p?.enabled ?? false} />
        {t("knowledge.providers.enabled")}
      </label>
    </Section>
  );
}

/** The provider's form in the dialog, in four parts: connection, mapping, rights and duties, costs. */
export function ProviderFields({ provider: p }: { provider?: Provider }) {
  return (
    <div className="space-y-4">
      <ConnectionSection p={p} />
      <MappingSection p={p} />
      <RightsSection p={p} />
      <CostsSection p={p} />
    </div>
  );
}
