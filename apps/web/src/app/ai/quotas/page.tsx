"use client";

import { useState } from "react";
import { Alert, number, Shell, Title, useData, useMay } from "@/components/shell";
import { ListToolbar, matches, Rows, SummaryRow } from "@/components/parts";
import { AiQuotaEdit, aiQuotaLine, type QuotaOrg } from "@/components/organisation-ai-quota";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

interface Row extends QuotaOrg {
  slug: string;
  aiTokensToday?: number;
  aiTokens30d?: number;
}
const load = () => api<{ organisations: Row[]; defaultAiDailyTokenBudget: number | null }>("/organisations");

/**
 * AI → Organisation quotas: each organisation's daily AI quota and what it used, set by AI and accounting
 * (organisations.aiQuota). Accounting comes into the AI area for this page alone and sees no provider,
 * key or model (the owner, 29.11.2026). The same quota is on the organisation's AI tab.
 */
export default function AiQuotasPage() {
  return (
    <Shell>
      <AiQuotasBody />
    </Shell>
  );
}

function AiQuotasBody() {
  const { data, error, reload } = useData(load);
  const write = useMay("organisations.aiQuota");
  const [filter, setFilter] = useState("");
  const fallback = data?.defaultAiDailyTokenBudget ?? null;
  const shown = data?.organisations.filter((o) => matches(filter, o.name, o.slug));
  return (
    <>
      <Title
        title={t("aiQuotas.title")}
        intro={t("aiQuotas.intro")}
        meta={data && t("aiQuotas.default", { tokens: number.format(fallback ?? 0) })}
      />
      <Alert text={error} />
      {data && !write && <p className="text-sm text-slate-500">{t("aiQuotas.readOnly")}</p>}
      <ListToolbar
        search={{ value: filter, onChange: setFilter, placeholder: t("aiQuotas.search") }}
        count={shown?.length}
      />
      {shown && (
        <Rows empty={t("aiQuotas.none")}>
          {shown.map((o) => (
            <SummaryRow
              key={o.id}
              title={o.name}
              meta={`${o.slug} · ${aiQuotaLine(o, fallback)} · ${t("organisations.aiTokensLine", {
                today: number.format(o.aiTokensToday ?? 0),
                month: number.format(o.aiTokens30d ?? 0),
              })}`}
              aside={write && <AiQuotaEdit org={o} fallback={fallback} onSaved={reload} />}
            />
          ))}
        </Rows>
      )}
    </>
  );
}
