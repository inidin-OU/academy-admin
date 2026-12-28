// First: the platform zone becomes Node's before any other module reads a time (the portal's ADR 0535).
import "./time/set-process-zone.js";
import "./pq-tls-start.js";
import { readFileSync } from "node:fs";
import { buildApp } from "./app.js";
import { startAlarms } from "./alarms.js";
import { startServerProbes } from "./server-probes.js";
import { loadConfig } from "./config.js";
import { coreRoleOf, createDb, endDb, migrate, platformGrants, portalState } from "./db.js";
import { resealMail } from "./mail.js";
import { parseTlsTargets, startFleetExport } from "./fleet-export.js";
import { dirname, join } from "node:path";
import { startHostUpdateListener } from "./host-update-listener.js";
import { startPqOverview } from "./pq-overview-check.js";
import { startLegalTextRefresh } from "./legal-texts.js";
import { startPriceSync } from "./price-sync.js";
import { startPayoutScheduler } from "./marketplace-scheduler.js";
import { startTicketMail } from "./ticket-mail.js";
import { startInbound } from "./ticket-inbound.js";
import { Auth } from "./auth.js";
import { startBaseOffers } from "./lab-base-offers.js";
import { startSecurityWatch, watchDeps } from "./security-watch.js";
import { startSecurityBuildChecks } from "./security-build-check.js";
import { checkClock } from "./time/start-check.js";
import { platformTimeZone } from "./time/platform-zone.js";
import { setIgnoredLog } from "./ignored.js";

const config = loadConfig();
if (config.singleRole) {
  console.warn(
    "!! CORE_DATABASE_URL is missing: one database role serves the console's schema and the portal's tables. " +
      "The next deploy (deploy/update.sh) makes academy_admin_core and writes CORE_DATABASE_URL; until then the portal's code can reach the console's data.",
  );
}
const db = createDb(config);
// Both database sessions and Node count in the platform zone, all set by the console itself; anything else was
// set over from outside, and the console doesn't start on it (the portal's ADR 0535).
await checkClock(db, platformTimeZone()).catch((err: unknown) => {
  console.error(`!! the console does not start: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
// The console comes first and runs alone (the portal's ADR 0449); a portal it finds must be new enough.
const portal = await portalState(db.core, config.coreSchemaMin);
if (portal === "old") {
  console.error(`the portal's core schema lacks ${config.coreSchemaMin}: update the portal first`);
  process.exit(1);
}
if (portal === "missing")
  console.warn("no portal in this database yet: the console runs alone; its areas with the portal's data say so");
await migrate(db.admin, (m) => console.log(m));
await platformGrants(db.admin, coreRoleOf(config));
// The mail's secrets under their own key (ADR 0003): sealed again once, the old SMTP address split.
const resealed = await resealMail(db.admin, config).catch((err: unknown) => {
  console.error(`!! the mail settings couldn't be sealed again: ${err instanceof Error ? err.message : String(err)}`);
  return "failed";
});
if (resealed === "resealed") console.log("the mail settings were sealed again with MAIL_SETTINGS_KEY");
if (resealed === "waiting")
  console.warn(
    "the mail settings wait to be sealed again: MAIL_SETTINGS_KEY or CONSOLE_KMS_KEY is missing, so nothing can send",
  );
const app = await buildApp(config, db);
// The failures the code ignores on purpose say so in the API's log, once per ten minutes and kind (ignored.ts).
setIgnoredLog(app.log);
await app.listen({ host: config.host, port: config.port });
// The platform's legal texts from Termly, looked at once a day (the portal's ADR 0275).
const stopLegalTexts = startLegalTextRefresh(db.core, config.termlyUrl, app.log);
// The AI models' list prices, synced once a day (the portal's ADR 0421); automatic changes are in the log without a person.
// Only in production unless PRICE_SYNC_AUTO says otherwise: a development console fetches nothing by itself.
const stopPriceSync = !config.priceSyncAuto
  ? () => undefined
  : startPriceSync(
      db,
      { urls: config.ai, production: config.production },
      config.prices,
      (staffId, action, detail) =>
        db.admin`insert into admin.audit (staff_id, action, detail, ip) values (${staffId}, ${action}, ${db.admin.json(detail as never)}, null)`.then(
          () => undefined,
        ),
      { log: app.log },
    );
// Every server of the installation through its host probe, every five minutes (ADR 0001). The console
// runs one API process; without its probe client certificate nothing is read.
const stopProbes = startServerProbes(db, config.hostProbes, {
  page: `${config.origin}/server`,
  ca: config.databaseCaFile ? readFileSync(config.databaseCaFile, "utf8") : null,
  log: app.log,
});
// The servers' update helpers fetch the orders a person sent here (ADR 0029): only where HOST_UPDATE_LISTEN is set
// and the probe's certificate is there, which this port shows as its own.
const { updateListen, certFile: probeCert, keyFile: probeKey } = config.hostProbes;
const updates =
  updateListen && probeCert && probeKey
    ? startHostUpdateListener(
        db,
        // The bundle the rotation writes beside the certificate (ADR 0031): what the helpers fetch.
        {
          listen: updateListen,
          certFile: probeCert,
          keyFile: probeKey,
          bundleFile: join(dirname(probeCert), "client-ca.crt"),
        },
        app.log,
      )
    : null;
const stopUpdates = () => new Promise<void>((done) => (updates ? updates.close(() => done()) : done()));
// The fleet's export on a loopback address (fleet-export.ts): the ops_* views and the servers as the
// console read them. Only where FLEET_EXPORTER_LISTEN is set.
const fleet = config.fleetExport.listen
  ? startFleetExport(db, config.fleetExport.listen, app.log, {
      readyUrl: config.fleetExport.readyUrl,
      tls: parseTlsTargets(config.fleetExport.tls),
    })
  : null;
const stopFleet = () => new Promise<void>((done) => (fleet ? fleet.close(() => done()) : done()));
// The post-quantum overview (ADR 0035): the console's own handshakes written every five minutes, every endpoint
// tried once an hour.
const stopPqOverview = startPqOverview(db, config, app.log);
// The ticket mails, sent by the console itself (ADR 0004).
const stopTicketMail = startTicketMail(db, config, app.log);
// Answers to tickets by email, read every minute (ADR 0006); a refused mail's reason goes into the log, never its content.
const inboundAuth = new Auth(db.admin, config);
const stopInbound = startInbound(
  db,
  config,
  (action, detail) => inboundAuth.audit(null, action, detail, null),
  (o, m) => app.log.warn(o, m),
);
// The restore check's and the malware scanner's alarms (ADR 0008), each where its switch says the console runs it.
const stopAlarms = startAlarms(db, `${config.origin}/server`, app.log);
// The marketplace's scheduled payout runs (ADR 0009 of this repository, the portal's ADR 0469): only while
// platform_settings.payoutScheduler says `console`, otherwise the portal's sweep does it.
const stopPayouts = startPayoutScheduler({ sql: db.core, auth: inboundAuth, config }, app.log);
// The security watch (ADR 0013): once a day what is installed against the known advisories, mailing what is new.
// Only in production (as the price sync); "Check now" on the page works everywhere.
const stopSecurity = config.production ? startSecurityWatch(db, watchDeps(db, config), app.log) : () => undefined;
// Newer bases for the lab images, once a month (ADR 0017): only a production console looks by itself.
const stopBases = config.production ? startBaseOffers(db, (url, init) => fetch(url, init), app.log) : () => undefined;
// A lab image's security build checked once a node reports its packages (ADR 0028): everywhere, as it reads only
// after someone asked for such a build.
const stopBuildChecks = startSecurityBuildChecks(db, (url, init) => fetch(url, init), app.log);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(
    signal,
    () =>
      void Promise.resolve(stopLegalTexts())
        .then(() => stopPriceSync())
        .then(() => stopProbes())
        .then(() => stopFleet())
        .then(() => stopUpdates())
        .then(() => stopTicketMail())
        .then(() => stopInbound())
        .then(() => stopAlarms())
        .then(() => stopPayouts())
        .then(() => stopSecurity())
        .then(() => stopBases())
        .then(() => stopBuildChecks())
        .then(() => stopPqOverview())
        .then(() => app.close())
        .then(() => endDb(db))
        .then(() => process.exit(0))
        // One step that fails must not leave the process half stopped, with an unhandled rejection.
        .catch((err: unknown) => {
          app.log.error({ err }, "shutdown failed");
          process.exit(1);
        }),
  );
