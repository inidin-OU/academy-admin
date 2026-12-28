/** A server's info lines on demand (the API's log-fetch.ts, ADR 0052): the answers' types and the choices offered. */

/** One fetched line: the common format's fields, the level by name. */
export interface FetchedLine {
  time: string | null;
  level: string;
  component: string;
  msg: string;
  requestId: string | null;
  stack: string | null;
}

/** One server's part of a fetch: its order's state, the helper's note ("n lines, the newest m shown") and the lines. */
export interface FetchedServer {
  address: string;
  host: string;
  state: "waiting" | "fetched" | "done" | "refused" | "failed" | "expired";
  note: string | null;
  lines: FetchedLine[];
}

/** A fetch: one server's lines of a window, or every server's lines of one request. */
export interface LogFetch {
  id: string;
  kind: "unit" | "request";
  requestId: string | null;
  units: string[];
  from: string;
  to: string;
  createdAt: string;
  done: boolean;
  servers: FetchedServer[];
}

/** What starting a fetch answers: its id, how many servers got the order and which were busy. */
export interface FetchStarted {
  id: string;
  sent: number;
  busy: string[];
}

/** A server's log shipper as the server page shows it (ADR 0052); null on a server where none delivered yet. */
export interface ShipperHealth {
  shippedAt: string;
  dropped: number;
  queued: number;
  lines: number;
  silent: boolean;
}

/** The periods a server's fetch offers, in minutes. */
export const FETCH_MINUTES = [15, 60, 240, 1440] as const;

/** How often the page asks again while servers have not answered. */
export const POLL_MS = 3000;

/** Whether a server's part is still on its way. */
export const pending = (s: FetchedServer) => s.state === "waiting" || s.state === "fetched";
