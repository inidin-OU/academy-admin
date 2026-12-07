"use client";

import { t, type MessageKey } from "@/lib/i18n";
import { ROLES } from "@/lib/logs";

/** A team member as the API's /api/team lists them. */
export interface Member {
  id: string;
  email: string;
  name: string;
  roles: string[];
  ready: boolean;
  locked: boolean;
  disabled: boolean;
  passkeys: number;
  mcpTokens: number;
  lastLoginAt: string | null;
  createdAt: string;
}

/** Whether they can sign in: ready, not yet, locked or disabled. */
export function StateBadge({ m }: { m: Member }) {
  const [text, tone] = m.disabled
    ? [t("team.disabled"), "bg-slate-200 text-slate-700"]
    : m.locked
      ? [t("team.locked"), "bg-red-50 text-red-800"]
      : m.ready
        ? [t("team.ready"), "bg-emerald-50 text-emerald-800"]
        : [t("team.pending"), "bg-amber-50 text-amber-900"];
  return <span className={`rounded px-1.5 py-0.5 text-xs ${tone}`}>{text}</span>;
}

/** Their roles, the global administrator's first and marked. */
export function RoleChips({ roles }: { roles: string[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {ROLES.filter((r) => roles.includes(r)).map((r) => (
        <span
          key={r}
          className={`rounded-full px-2 py-0.5 text-xs ${r === "admin" ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-700"}`}
        >
          {t(`roles.${r}` as MessageKey)}
        </span>
      ))}
    </span>
  );
}

/** Tick boxes for the roles, each with what it is for. */
export function RolePicker({
  value,
  onChange,
  disabled,
}: {
  value: string[];
  onChange: (roles: string[]) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {ROLES.map((r) => (
        <label
          key={r}
          className={`flex gap-2 rounded-xl border px-3 py-2 text-sm ${value.includes(r) ? "border-brand-300 bg-brand-50/40" : "border-slate-200"} ${disabled ? "opacity-60" : "cursor-pointer hover:border-slate-300"}`}
        >
          <input
            type="checkbox"
            className="mt-0.5"
            checked={value.includes(r)}
            disabled={disabled}
            onChange={(e) => onChange(e.target.checked ? [...value, r] : value.filter((x) => x !== r))}
          />
          <span>
            <span className="font-medium">{t(`roles.${r}` as MessageKey)}</span>
            <span className="block text-xs text-slate-500">{t(`roleHints.${r}` as MessageKey)}</span>
          </span>
        </label>
      ))}
    </div>
  );
}
