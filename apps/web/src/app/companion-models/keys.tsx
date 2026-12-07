"use client";

/** The signing keys tab of the learning app models page: a list of its own, apart from the models. */
import { CopyLine } from "@/components/copy-line";
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { t } from "@/lib/i18n";
import { day, type Key } from "./model";

/** The catalog's signing keys, each folded to whether it signs now; open for its public parts to copy. */
export function Keys({ keys }: { keys: Key[] }) {
  return (
    <section className="space-y-2 text-sm">
      <More text={t("companionModels.keys.intro")} className="max-w-3xl text-sm text-slate-600" />
      {!keys.length && <p className="text-sm text-slate-500">{t("companionModels.keys.none")}</p>}
      {keys.map((k) => (
        <Fold
          key={k.kid}
          card
          title={
            k.retiredAt
              ? t("companionModels.keys.retired", { when: day(k.retiredAt) })
              : t("companionModels.keys.active")
          }
          meta={`${k.kty ?? "?"} ${k.crv ?? ""} · ${t("companionModels.keys.created", { when: day(k.createdAt) })}`}
        >
          <div className="grid gap-1.5">
            <span className="text-xs text-slate-500">kid</span>
            <CopyLine value={k.kid} label="kid" />
            {k.x && (
              <>
                <span className="text-xs text-slate-500">x</span>
                <CopyLine value={k.x} label="x" />
              </>
            )}
            {k.y && (
              <>
                <span className="text-xs text-slate-500">y</span>
                <CopyLine value={k.y} label="y" />
              </>
            )}
            <span className="text-xs text-slate-500">{t("companionModels.keys.jwk")}</span>
            <CopyLine
              value={JSON.stringify({ kty: k.kty, crv: k.crv, x: k.x, y: k.y, kid: k.kid })}
              label={t("companionModels.keys.jwk")}
            />
          </div>
        </Fold>
      ))}
    </section>
  );
}
