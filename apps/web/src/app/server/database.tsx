"use client";

/** The server page's database tab: the platform database's size, its connections and its largest tables. */
import { Fold } from "@/components/fold";
import { bytes, card, heading, number } from "@/components/shell";
import { t } from "@/lib/i18n";
import { Chip, Meter } from "./meter";
import type { Status } from "./model";

/** The database: name, version and size, the connections against their limit, and the largest tables folded. */
export function Database({ db, limit, warnShare }: { db: Status["database"]; limit: number; warnShare: number }) {
  return (
    <section>
      <h2 className={heading}>{t("server.database")}</h2>
      <div className={`${card} space-y-3 px-4 py-3 text-sm`}>
        <div className="flex flex-wrap items-center gap-2">
          <p>{t("server.databaseLine", { name: db.name, version: db.version, size: bytes(db.sizeBytes) })}</p>
          <Chip level={db.level} />
        </div>
        <Meter
          label={t("server.metrics.connections")}
          value={db.connectionsShare}
          limit={limit}
          warnShare={warnShare}
          level={db.level}
          text={t("server.connectionsOf", { connections: db.connections, max: db.maxConnections })}
        />
        <Fold
          title={t("server.largestTables")}
          meta={
            db.largestTables[0] ? `${db.largestTables[0].name} · ${bytes(db.largestTables[0].sizeBytes)}` : undefined
          }
        >
          <table className="w-full">
            <tbody>
              {db.largestTables.map((tb) => (
                <tr key={tb.name} className="border-t border-slate-100">
                  <td className="py-1 font-mono text-xs">{tb.name}</td>
                  <td className="py-1 text-right tabular-nums">{bytes(tb.sizeBytes)}</td>
                  <td className="py-1 text-right tabular-nums text-slate-500">
                    {t("server.rows", { rows: number.format(tb.rows) })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Fold>
      </div>
    </section>
  );
}
