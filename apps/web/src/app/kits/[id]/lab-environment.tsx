import { t, type MessageKey } from "@/lib/i18n";

/** A topic's lab environment as the API's kits-store.ts gives it. */
export interface TopicLabEnvironment {
  key: string;
  title: string;
  version: number;
  base: string;
  blocks: string[];
  imageStatus: string;
  /** Its image names a base no lab node runs yet: the portal fixes it at its next refresh (ADR 0020). */
  unpinned?: boolean;
}

/** The topic's lab environment: its choice and its image's state, or none. */
export function LabEnvironmentLine({ env }: { env: TopicLabEnvironment | null }) {
  if (!env) return <p>{t("kits.lab.none")}</p>;
  return (
    <p>
      {env.title} ({env.key} v{env.version}) · {[env.base, ...env.blocks].join(", ")} ·{" "}
      {t(`kits.lab.image.${env.imageStatus}` as MessageKey)}
      {env.unpinned && <span className="block text-slate-500">{t("lab.unpinned")}</span>}
    </p>
  );
}
