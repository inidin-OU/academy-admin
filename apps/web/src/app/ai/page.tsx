"use client";

import { Shell } from "@/components/shell";
import { AiBody } from "./_parts/body";

/**
 * The platform's AI: the switch, then tabs. The overview shows what every task uses now (provider,
 * model, effort) without opening anything; then the providers with their models, the providers and
 * effort per task, the languages spoken and the use. The parts are in _parts/.
 */
export default function AiPage() {
  return (
    <Shell>
      <AiBody />
    </Shell>
  );
}
