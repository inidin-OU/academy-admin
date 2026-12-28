/*
 * The operator alarms the console runs (ADR 0008): the restore check's, at its start and hourly, and the malware
 * scanner's, 30 seconds after the start and every five minutes (as the portal's timers were). Each round asks the
 * switch in platform_settings first (`restoreAlarm`, `scannerAlarm`): where it says `portal`, or has no row, the
 * portal runs the alarm and this does nothing. The total outages of the platform's AI chains (ADR 0023) are the
 * console's alone, from the start: 30 seconds after the start and every five minutes. So is the alarm on the
 * platform's errors (ADR 0053): new kinds and spikes under Logs → Errors and events, every five minutes. One console
 * process runs; a round that fails is logged and tried again.
 */

import { AI_OUTAGE_ALARM_EVERY_MS, aiOutageAlarmRound } from "./ai-outage-alarm.js";
import type { Db } from "./db.js";
import { OPS_EVENT_ALARM_EVERY_MS, opsEventAlarmRound } from "./ops-event-alarm.js";
import { RESTORE_ALARM_EVERY_MS, restoreAlarmRound } from "./restore-alarm.js";
import { SCANNER_ALARM_EVERY_MS, scannerAlarmRound } from "./scanner-alarm.js";

/** Starts the rounds of every alarm, each on its own timer; gives back what stops them. */
export function startAlarms(
  db: Db,
  page: string,
  log: { warn(o: unknown, m?: string): void },
  every: {
    restore: number;
    scanner: number;
    aiOutage?: number;
    opsEvents?: number;
    first: number;
  } = {
    restore: RESTORE_ALARM_EVERY_MS,
    scanner: SCANNER_ALARM_EVERY_MS,
    aiOutage: AI_OUTAGE_ALARM_EVERY_MS,
    opsEvents: OPS_EVENT_ALARM_EVERY_MS,
    first: 30_000,
  },
): () => Promise<void> {
  let stopped = false;
  const running = new Set<Promise<unknown>>();
  const run = (round: () => Promise<unknown>, what: string) => () => {
    if (stopped) return;
    const p: Promise<unknown> = round()
      .catch((err: unknown) => log.warn({ err }, `${what}: the round failed`))
      .finally(() => running.delete(p));
    running.add(p);
  };
  const restore = run(() => restoreAlarmRound(db, page), "restore check alarm");
  const scanner = run(() => scannerAlarmRound(db, page), "malware scanner alarm");
  const aiOutage = run(() => aiOutageAlarmRound(db, page), "AI outage alarm");
  const opsEvents = run(() => opsEventAlarmRound(db, page), "errors alarm");
  const timers = [
    setInterval(restore, every.restore),
    setInterval(scanner, every.scanner),
    setInterval(aiOutage, every.aiOutage ?? AI_OUTAGE_ALARM_EVERY_MS),
    setInterval(opsEvents, every.opsEvents ?? OPS_EVENT_ALARM_EVERY_MS),
  ];
  const first = [restore, scanner, aiOutage, opsEvents].map((round) => setTimeout(round, every.first));
  for (const t of [...timers, ...first]) t.unref();
  return async () => {
    stopped = true;
    for (const t of timers) clearInterval(t);
    for (const t of first) clearTimeout(t);
    await Promise.all(running);
  };
}
