"use client";

/** A provider form's choice of a model per role and of the voice. */
import { field } from "@/components/shell";
import {
  type AiVendor,
  mistralReadsNewerVoices,
  type ModelKind,
  type ModelList,
  type ModelRole,
  type VoiceList,
  voicesForModel,
  voiceText,
} from "@/lib/ai";
import { date } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { type ReactNode, useState } from "react";
import { OTHER, roleName, tk } from "./common";

export type Lists = Partial<Record<ModelKind, ModelList>>;
export type Prices = Partial<
  Record<ModelRole, { input: string; output: string; cacheRead?: string; cacheWrite?: string }>
>;

export const PRICE_LABEL: Record<ModelRole, "inputPrice" | "pricePerMinute" | "pricePerMillionChars"> = {
  reasoning: "inputPrice",
  standard: "inputPrice",
  fast: "inputPrice",
  embeddings: "inputPrice",
  transcription: "pricePerMinute",
  speech: "pricePerMillionChars",
  pronunciation: "pricePerMinute",
  voice: "pricePerMinute",
};

/**
 * The price fields' step: prices are stored with four decimals (numeric(10, 4)), and the price sync
 * writes such prices (0.0375). A coarser step makes a stored price invalid, and inside the closed
 * "Prices" section the browser can't show it: Save did nothing ("invalid form control is not focusable").
 */
export const PRICE_STEP = "0.0001";

export function Labelled({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="grid gap-1">
      {label}
      {children}
      {hint && <span className="text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

/** One role's model: the loaded list with "– none –" (and "another model"), or a text field when the server lists none. */
export function RoleModel({
  role,
  value,
  onChange,
  list,
  loaded,
  stored,
  unavailable,
}: {
  role: ModelRole;
  value: string;
  onChange: (v: string) => void;
  list: ModelList | undefined;
  loaded: boolean;
  stored: string | null;
  unavailable: string | null;
}) {
  const [custom, setCustom] = useState(false);
  const label = roleName(role);
  const hint = tk(`ai.roleHints.${role}`);
  if (unavailable)
    return (
      <Labelled label={label} hint={unavailable}>
        <select className={field} disabled defaultValue="">
          <option value="">{t("ai.providers.noModel")}</option>
        </select>
      </Labelled>
    );
  if ((loaded && list && !list.listed) || custom) {
    return (
      <Labelled label={label} hint={`${hint} ${t(custom ? "ai.providers.otherHint" : "ai.providers.typedHint")}`}>
        <input
          className={field}
          value={value}
          maxLength={200}
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
        />
      </Labelled>
    );
  }
  const ids = (list?.models ?? []).map((m) => m.id);
  const extra = [stored, value].filter(
    (v, i, all): v is string => Boolean(v) && !ids.includes(v!) && all.indexOf(v) === i,
  );
  const text = (m: { id: string; label?: string; created?: string }) => {
    const name = m.label && m.label !== m.id ? `${m.label} (${m.id})` : m.id;
    return m.created ? t("ai.providers.modelOption", { model: name, date: date(m.created) }) : name;
  };
  return (
    <Labelled label={label} hint={hint}>
      <select
        className={field}
        value={value}
        onChange={(e) => (e.target.value === OTHER ? (setCustom(true), onChange("")) : onChange(e.target.value))}
      >
        <option value="">{t("ai.providers.noModel")}</option>
        {extra.map((id) => (
          <option key={id} value={id}>
            {id}
          </option>
        ))}
        {(list?.models ?? []).map((m) => (
          <option key={m.id} value={m.id}>
            {text(m)}
          </option>
        ))}
        {loaded && <option value={OTHER}>{t("ai.providers.other")}</option>}
      </select>
    </Labelled>
  );
}

/** The speech output model's voice: from the provider's voices, or typed in. Only an own server, Azure and ElevenLabs need one. */
export function VoicePicker({
  value,
  onChange,
  list,
  stored,
  vendor,
  model,
}: {
  value: string;
  onChange: (v: string) => void;
  list: VoiceList | null;
  stored: string | null;
  vendor: AiVendor;
  model: string;
}) {
  const [custom, setCustom] = useState(false);
  const label = t("ai.providers.voice");
  const limited = vendor === "mistral" && Boolean(model.trim()) && mistralReadsNewerVoices(model) === false;
  const hint =
    vendor === "mistral"
      ? `${t("ai.providers.voiceMistralHint")}${limited ? ` ${t("ai.providers.voiceOlderModel")}` : ""}`
      : vendor === "openai"
        ? t("ai.providers.voiceOptionalHint")
        : t("ai.providers.voiceHint");
  const voices = list ? voicesForModel(vendor, model.trim() || null, list.voices) : [];
  if (!list || !list.listed || custom) {
    return (
      <Labelled
        label={label}
        hint={`${hint} ${t(custom ? "ai.providers.voiceOtherHint" : list ? "ai.providers.voiceTypedHint" : "ai.providers.voiceLoadHint")}`}
      >
        <input
          className={field}
          value={value}
          maxLength={200}
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
        />
      </Labelled>
    );
  }
  const ids = voices.map((v) => v.id);
  const extra = [stored, value].filter(
    (v, i, all): v is string => Boolean(v) && !ids.includes(v!) && all.indexOf(v) === i,
  );
  return (
    <Labelled label={label} hint={hint}>
      <select
        className={field}
        value={value}
        onChange={(e) => (e.target.value === OTHER ? (setCustom(true), onChange("")) : onChange(e.target.value))}
      >
        <option value="">
          {vendor === "mistral"
            ? t("ai.providers.voiceDefaultMistral")
            : vendor === "openai"
              ? t("ai.providers.voiceDefault")
              : t("ai.providers.voiceChoose")}
        </option>
        {extra.map((id) => (
          <option key={id} value={id}>
            {id}
          </option>
        ))}
        {voices.map((v) => (
          <option key={v.id} value={v.id}>
            {voiceText(v)}
          </option>
        ))}
        <option value={OTHER}>{t("ai.providers.otherVoice")}</option>
      </select>
    </Labelled>
  );
}

/**
 * Adding a provider (no `connection`) or editing one: vendor, key (an own server or Azure: its
 * address; ElevenLabs: its address only for data residency in the EU), "Load models", a model per role (speech output with its voice), prices, name and
 * monthly budget. The API checks every chosen model before anything is stored.
 */
