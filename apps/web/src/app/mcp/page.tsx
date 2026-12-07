/** Manage personal MCP tokens, review individual assistant actions and install console skills. */
"use client";

import { useState } from "react";
import { Alert, button, field, heading, quiet, Shell, Title, useData, useMe, when } from "@/components/shell";
import { ConfirmAgain } from "@/components/confirm-again";
import { FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { More, Steps } from "@/components/parts";
import { api } from "@/lib/api";
import { mcpClientConfig } from "@/lib/mcp";
import { t, type MessageKey } from "@/lib/i18n";
import { CopyLine } from "@/components/copy-line";
import { McpSkills } from "@/components/mcp-skills";
import { McpApproval } from "@/components/mcp-approval";

interface Token {
  id: string;
  name: string;
  prefix: string;
  scope: "read" | "write";
  mine: boolean;
  staff: { id: string; name: string; email: string };
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  revokedAt: string | null;
  state: "active" | "expired" | "revoked";
}
interface Tokens {
  endpoint: string;
  maxDays: number;
  canWrite: boolean;
  tokens: Token[];
}
const load = () => api<Tokens>("/mcp/tokens");

/**
 * MCP access: each team member's own tokens for the console's MCP endpoint (admins see everyone's),
 * the endpoint's address, and how to add it to an MCP client. A new token is made in a pop-up, which
 * then shows it once with the steps to add it to a client.
 */
export default function McpPage() {
  return (
    <Shell>
      <McpBody />
    </Shell>
  );
}

function McpBody() {
  const { staff } = useMe();
  const { data, error, busy, act, reload } = useData(load);
  const add = useDialog();
  const ask = useConfirm();
  const [scope, setScope] = useState<"read" | "write">("read");

  if (!data)
    return (
      <>
        <Title title={t("mcp.title")} />
        <Alert text={error} />
      </>
    );
  const admin = staff.roles.includes("admin");
  return (
    <>
      <Title
        title={t("mcp.title")}
        intro={t("mcp.intro")}
        actions={
          <button
            type="button"
            className={button}
            onClick={() => {
              setScope("read");
              add.show();
            }}
          >
            + {t("mcp.new")}
          </button>
        }
      />
      <Alert text={error} />

      <section className="space-y-2">
        <h2 className={heading}>{admin ? t("mcp.allTokens") : t("mcp.yourTokens")}</h2>
        {data.tokens.length === 0 ? (
          <p className="text-sm text-slate-500">{t("mcp.none")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full overflow-hidden rounded-xl border border-slate-200 bg-white text-sm">
              <thead className="bg-slate-50 text-left text-slate-500">
                <tr>
                  <th className="px-3 py-2">{t("mcp.name")}</th>
                  {admin && <th className="px-3 py-2">{t("mcp.owner")}</th>}
                  <th className="px-3 py-2">{t("mcp.scope")}</th>
                  <th className="px-3 py-2">{t("mcp.used")}</th>
                  <th className="px-3 py-2">{t("mcp.state")}</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {data.tokens.map((k) => (
                  <tr key={k.id} className="border-t border-slate-100 align-top">
                    <td className="px-3 py-2">
                      <p className="font-medium">{k.name}</p>
                      <p className="font-mono text-xs text-slate-500">{k.prefix}…</p>
                    </td>
                    {admin && (
                      <td className="px-3 py-2">
                        {k.mine ? (
                          t("mcp.you")
                        ) : (
                          <>
                            <p>{k.staff.name}</p>
                            <p className="text-slate-500">{k.staff.email}</p>
                          </>
                        )}
                      </td>
                    )}
                    <td className="px-3 py-2">{t(`mcp.scopes.${k.scope}` as MessageKey)}</td>
                    <td className="px-3 py-2 text-slate-600">{k.lastUsedAt ? when(k.lastUsedAt) : t("mcp.never")}</td>
                    <td className="px-3 py-2 text-slate-600">
                      {k.state === "active"
                        ? t("mcp.until", { at: when(k.expiresAt) })
                        : t(`mcp.states.${k.state}` as MessageKey)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {k.state === "active" && (
                        <button
                          type="button"
                          className={quiet}
                          disabled={busy}
                          onClick={() =>
                            void (async () => {
                              if (
                                await ask.confirm({
                                  title: t("mcp.revoke"),
                                  body: t("mcp.revokeConfirm", { name: k.name }),
                                  danger: true,
                                  confirmLabel: t("mcp.revoke"),
                                })
                              )
                                void act(() => api(`/mcp/tokens/${k.id}/revoke`, {}));
                            })()
                          }
                        >
                          {t("mcp.revoke")}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-1 text-sm">
        <h2 className={heading}>{t("mcp.endpoint")}</h2>
        <CopyLine value={data.endpoint} label={t("mcp.endpoint")} />
        <More text={`${t("mcp.endpointHint")} ${t("mcp.teamNotHere")}`} className="text-sm text-slate-600" />
      </section>

      {data.canWrite && (
        <McpApproval
          tokens={data.tokens.filter((token) => token.mine && token.state === "active" && token.scope === "write")}
        />
      )}
      <McpSkills />

      <FormDialog
        {...add.props}
        title={t("mcp.new")}
        submitLabel={t("mcp.create")}
        // The second step sits above the form (a form of its own), shown once the scope may change things.
        description={
          data.canWrite && scope === "write" ? (
            <div className="mt-2 text-slate-800">
              <ConfirmAgain hint={t("mcp.confirmHint")} />
            </div>
          ) : undefined
        }
        onSubmit={async (f) => {
          const r = await api<{ secret: string }>("/mcp/tokens", {
            name: String(f.get("name") ?? "").trim(),
            scope: String(f.get("scope") ?? "read"),
            days: Number(f.get("days") ?? 30),
          });
          await reload();
          return (
            <div role="status" className="space-y-3">
              <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">{t("mcp.shownOnce")}</p>
              <CopyLine value={r.secret} large />
              <h3 className="font-medium">{t("mcp.howTo")}</h3>
              <Steps
                items={[
                  {
                    title: t("mcp.howToClaudeCode"),
                    copy: `claude mcp add --transport http academy-admin ${data.endpoint} --header "Authorization: Bearer ${r.secret}"`,
                  },
                  { title: t("mcp.howToJson"), copy: mcpClientConfig(data.endpoint, r.secret) },
                ]}
              />
            </div>
          );
        }}
      >
        <label className="grid gap-1">
          {t("mcp.name")}
          <input
            className={field}
            name="name"
            required
            maxLength={100}
            placeholder={t("mcp.namePlaceholder")}
            autoComplete="off"
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            {t("mcp.scope")}
            <select
              className={field}
              name="scope"
              value={scope}
              onChange={(e) => setScope(e.target.value === "write" ? "write" : "read")}
            >
              <option value="read">{t("mcp.scopes.read")}</option>
              {data.canWrite && <option value="write">{t("mcp.scopes.write")}</option>}
            </select>
          </label>
          <label className="grid gap-1">
            {t("mcp.days")}
            <input className={field} name="days" type="number" min={1} max={data.maxDays} defaultValue={30} required />
          </label>
        </div>
        <More text={data.canWrite ? t("mcp.scopeHint") : t("mcp.readOnlyHint")} />
      </FormDialog>
      {ask.element}
    </>
  );
}
