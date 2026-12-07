"use client";

import { button, heading, useData } from "@/components/shell";
import { More, Steps } from "@/components/parts";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

interface Skills {
  skills: string[];
  version: string;
  mcpUrl: string;
}
const load = () => api<Skills>("/mcp/skills");

/**
 * Skills for the team member's own assistant (ADR 0011): the ones their roles get, as a zip for
 * Claude or Codex, and how to install them. The zip holds the address, never a token.
 */
export function McpSkills() {
  const { data } = useData(load);
  if (!data) return null;
  const env = "ACADEMY_CONSOLE_TOKEN";
  return (
    <section className="space-y-2 text-sm">
      <h2 className={heading}>{t("mcp.skills.title")}</h2>
      <More text={t("mcp.skills.intro")} className="text-sm text-slate-600" />
      <p className="text-slate-600">
        {t("mcp.skills.yours")}: {data.skills.map((s) => s.replace(/^console-/, "")).join(", ")} ·{" "}
        {t("mcp.skills.version", { version: data.version })}
      </p>
      <div className="flex flex-wrap gap-2">
        <a className={button} href="/api/mcp/skills/claude" download>
          {t("mcp.skills.claude")}
        </a>
        <a className={button} href="/api/mcp/skills/codex" download>
          {t("mcp.skills.codex")}
        </a>
      </div>
      <h3 className="pt-2 font-medium">{t("mcp.skills.howTo")}</h3>
      <Steps
        items={[
          { title: t("mcp.skills.stepToken"), copy: env },
          { title: t("mcp.skills.stepClaude") },
          {
            title: t("mcp.skills.stepCodex"),
            copy: `[mcp_servers.academy-admin]\nurl = "${data.mcpUrl}"\nbearer_token_env_var = "${env}"`,
          },
        ]}
      />
    </section>
  );
}
