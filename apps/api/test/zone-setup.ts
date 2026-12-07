// Runs first before each test file: Node counts in the platform zone, as the console does after its start (the
// portal's ADR 0535), whatever the machine says: a TZ from Git Bash doesn't reach Node on Windows, and CI's
// machines count in UTC. TEST_TZ puts Node in another zone, TEST_DB_TIME_ZONE the database sessions (db.ts).
import { platformTimeZone, setProcessZone } from "../src/time/platform-zone.js";

setProcessZone(process.env.TEST_TZ?.trim() || platformTimeZone());
