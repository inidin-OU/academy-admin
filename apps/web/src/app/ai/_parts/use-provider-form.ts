"use client";

/** A provider form's state and what it does: load the lists of models and voices, and save. */
import { useState, type FormEvent } from "react";
import {
  isText,
  MODEL_KINDS,
  MODEL_ROLES,
  speechOnly,
  takesEffort,
  vendorOffers,
  type AiVendor,
  type ConnectionView,
  type Effort,
  type ModelList,
  type ModelRole,
  type VoiceList,
} from "@/lib/ai";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { aiError, amountOf, shown, vendorName, type Apply } from "./common";
import type { Lists, Prices } from "./model-fields";
import { addBody, listBody, updateBody } from "./provider-bodies";

export interface ProviderFormProps {
  apply: Apply;
  connection?: ConnectionView | undefined;
  onDone: (saved: boolean) => void;
}

/** The prices a stored provider has, as the form shows them. */
const storedPrices = (connection: ConnectionView | undefined): Prices =>
  Object.fromEntries(
    MODEL_ROLES.map((r) => [
      r,
      {
        input: shown(connection?.models[r]?.inputPrice),
        output: shown(connection?.models[r]?.outputPrice),
        cacheRead: shown(connection?.models[r]?.cacheReadPrice),
        cacheWrite: shown(connection?.models[r]?.cacheWritePrice),
      },
    ]),
  );

/** Whether a new provider's models can be loaded: an own server needs its address, the others a key (Azure also its address). */
const canLoadNew = (vendor: AiVendor, key: string, endpoint: string) =>
  vendor === "compatible"
    ? endpoint.trim().length > 0 && (!key || key.length >= 8)
    : key.length >= 8 && (vendor !== "azure" || endpoint.trim().length > 0);

/** The form's fields, with what follows from them. */
export function useProviderFields(connection: ConnectionView | undefined) {
  const editing = Boolean(connection);
  const storedModel = (role: ModelRole) => connection?.models[role]?.model ?? null;
  const [vendor, setVendor] = useState<AiVendor>(connection?.vendor ?? "anthropic");
  const [apiKey, setApiKey] = useState("");
  const [endpoint, setEndpoint] = useState(connection?.endpoint ?? "");
  const [name, setName] = useState(connection?.name ?? vendorName("anthropic"));
  const [nameTouched, setNameTouched] = useState(editing);
  const [budget, setBudget] = useState(shown(connection?.monthlyBudget));
  const [models, setModels] = useState<Partial<Record<ModelRole, string>>>(() =>
    Object.fromEntries(MODEL_ROLES.map((r) => [r, storedModel(r) ?? ""])),
  );
  const [prices, setPrices] = useState<Prices>(() => storedPrices(connection));
  const [efforts, setEfforts] = useState<Partial<Record<ModelRole, Effort | "">>>(() =>
    Object.fromEntries(MODEL_ROLES.filter(isText).map((r) => [r, connection?.models[r]?.effort ?? ""])),
  );
  const storedVoice = connection?.models.speech?.voice ?? null;
  const [voice, setVoice] = useState(storedVoice ?? "");
  const [lists, setLists] = useState<Lists | null>(null);
  const [voices, setVoices] = useState<VoiceList | null>(null);
  const own = vendor === "compatible";
  const key = apiKey.trim();
  const chosen = MODEL_ROLES.filter((r) => models[r]?.trim());
  return {
    editing,
    storedModel,
    vendor,
    setVendor,
    apiKey,
    setApiKey,
    endpoint,
    setEndpoint,
    name,
    setName,
    nameTouched,
    setNameTouched,
    budget,
    setBudget,
    models,
    setModels,
    prices,
    setPrices,
    efforts,
    setEfforts,
    storedVoice,
    voice,
    setVoice,
    lists,
    setLists,
    voices,
    setVoices,
    own,
    azure: vendor === "azure",
    // ElevenLabs: a key, and its own address only for an account with data residency in the EU (portal ADR 0436).
    eleven: vendor === "elevenlabs",
    key,
    canLoad: editing || canLoadNew(vendor, key, endpoint),
    chosen,
    dropped: editing && MODEL_ROLES.some((r) => storedModel(r) && !models[r]?.trim()),
    speaks: Boolean(models.speech?.trim()),
    voiceOptional: !own && !speechOnly(vendor),
    thinks: takesEffort(vendor),
    textChosen: chosen.filter(isText),
  };
}

export type ProviderFields = ReturnType<typeof useProviderFields>;

/** Loading the lists, starting over after a change, and saving. */
export function useProviderActions(p: ProviderFormProps, f: ProviderFields) {
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { apply, connection, onDone } = p;

  /** Another vendor, address or key: the models are loaded again (a new provider's choices go with them). */
  function reset() {
    f.setLists(null);
    f.setVoices(null);
    setLoadError(null);
    if (!f.editing) {
      f.setModels({});
      f.setVoice("");
    }
  }

  async function loadModels() {
    setLoading(true);
    setLoadError(null);
    const body = listBody(f, connection);
    const kinds = MODEL_KINDS.filter((k) => vendorOffers(f.vendor, k));
    try {
      const [loaded, voiceList] = await Promise.all([
        Promise.all(kinds.map((kind) => api<ModelList>("/ai/models/list", { kind, ...body }))),
        vendorOffers(f.vendor, "speech")
          ? api<VoiceList>("/ai/voices/list", body).catch((): VoiceList => ({ voices: [], listed: false }))
          : Promise.resolve(null),
      ]);
      f.setLists(Object.fromEntries(kinds.map((k, i) => [k, loaded[i]])) as Lists);
      f.setVoices(voiceList);
    } catch (e) {
      f.setLists(null);
      setLoadError(aiError(e));
    } finally {
      setLoading(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.chosen.length) return setError(t("ai.providers.atLeastOne"));
    if (f.speaks && !f.voiceOptional && !f.voice.trim()) return setError(t("ai.providers.voiceNeeded"));
    setBusy(true);
    setError(null);
    const next = amountOf(f.budget);
    const named = f.speaks ? f.voice.trim() : "";
    const failed = await apply(() =>
      connection
        ? api(`/ai/connections/${connection.id}`, undefined, "PATCH", updateBody(f, connection, next, named))
        : api("/ai/connections", addBody(f, next, named)),
    );
    setBusy(false);
    setError(failed);
    if (!failed) onDone(true);
  }

  return { loading, loadError, busy, error, reset, loadModels, submit };
}

export type ProviderActions = ReturnType<typeof useProviderActions>;
