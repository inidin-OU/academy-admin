"use client";

/** What the marketplace page's parts share: the presets and overrides, the tabs, a section, radios and a payout choice. */
import type { ReactNode } from "react";
import { card, field } from "@/components/shell";
import { t, type MessageKey } from "@/lib/i18n";
import { MARKETPLACE_TABS } from "@/lib/marketplace";

/** What organisations may use while the marketplace is on: the three ways of setting the defaults. */
export const PRESETS = {
  choice: { allowOwn: true, allowMarketplace: true },
  marketplaceOnly: { allowOwn: false, allowMarketplace: true },
  ownOnly: { allowOwn: true, allowMarketplace: false },
} as const;
export type Preset = keyof typeof PRESETS;
export const presetOf = (v: { allowOwn: boolean; allowMarketplace: boolean }): Preset =>
  v.allowOwn && v.allowMarketplace ? "choice" : v.allowOwn ? "ownOnly" : "marketplaceOnly";

export type Override = "default" | "yes" | "no";
export const overrideOf = (v: boolean | null): Override => (v === null ? "default" : v ? "yes" : "no");
export const valueOf = (o: Override) => (o === "default" ? null : o === "yes");

/** The page's parts (lib/marketplace.ts). */
export const TABS = MARKETPLACE_TABS;
export type Tab = (typeof TABS)[number];
/** The tabs the payout settings fill: one form, saved together, kept while moving between them. */
export const PAYOUT_TABS: readonly Tab[] = ["providers", "money", "refunds", "documents"];

export function Radios<K extends string>({
  name,
  value,
  options,
  label,
  hint,
  onPick,
}: {
  name: string;
  value: K | null;
  options: readonly K[];
  label: (o: K) => string;
  hint: (o: K) => string;
  onPick: (v: K) => void;
}) {
  return (
    <div className="space-y-1.5">
      {options.map((o) => (
        <label key={o} className="flex items-start gap-2">
          <input type="radio" name={name} className="mt-1" checked={value === o} onChange={() => onPick(o)} />
          <span>
            {label(o)}
            <span className="block text-xs text-slate-500">{hint(o)}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

/** One topic of the settings, a card of its own so topics stand apart. */
export function Section({ title, about, children }: { title: string; about?: string; children: ReactNode }) {
  return (
    <section className={`${card} space-y-3 px-4 py-4 text-sm`}>
      <div>
        <h2 className="font-semibold text-slate-900">{title}</h2>
        {about && <p className="text-xs text-slate-500">{about}</p>}
      </div>
      {children}
    </section>
  );
}

export const pk = (k: string) => `marketplace.payouts.${k}` as MessageKey;

/** A field of the exception dialog: it shrinks to its column instead of running over the next one. */
export const wide = `${field} w-full min-w-0`;

/** One of the payout settings' choices: a radio per option, each with its hint. */
export const choice = <K extends string>(name: string, value: K, options: readonly K[], onPick: (v: K) => void) => (
  <Radios
    name={`payouts-${name}`}
    value={value}
    options={options}
    label={(o) => t(pk(`${name}.${o}`))}
    hint={(o) => t(pk(`${name}Hints.${o}`))}
    onPick={onPick}
  />
);
