/** Texts of a server's logs (the API's log-fetch.ts, ADR 0052): its log shipper and its info lines on demand. */
export const serverLogsTexts = {
  serverLogs: {
    title: "Logs",
    shipper: {
      meta: "Shipper delivered {at}",
      silent: "Shipper silent since {at}",
      none: "No log shipper yet",
      status:
        "Its log shipper sends this server's warnings and errors to Logs → Errors and events. Last delivery {at}; {lines} lines taken all together; {dropped} dropped because the console couldn't be reached for long; {queued} waiting. Info lines stay on the server for 30 days.",
      how: "No log shipper has delivered from this server yet. Run the host probe's install.sh there again with log-ship.sh beside it (docs/host-probe.md); the portal's, the console's, the website's and the lab node's own updates renew it where the probe is.",
    },
    unit: "Service",
    allUnits: "All of ours",
    period: "Period",
    lastMinutes: "{n, plural, =1440 {Last day} =60 {Last hour} other {Last # minutes}}",
    fetch: "Fetch log",
    fetchHint:
      "The server's update helper fetches the order within a minute and answers with the newest lines that fit in 48 KB, redacted on the server. The fetch is in the console's log; the lines stay here a day.",
    window: "From {from} to {to}",
    waiting: "waiting for the servers",
    noServers: "No server's update helper listens: none could be asked.",
    noLines: "No lines in this window.",
    busy: "Busy with another order, not asked: {servers}",
    stack: "Stack",
    states: {
      waiting: "Waiting for the server",
      fetched: "The server is reading",
      done: "Answered",
      refused: "Refused",
      failed: "Failed",
      expired: "Not fetched in time",
    },
    request: {
      title: "This request on every server",
      intro:
        "Fetches every line that names this request from every server whose update helper listens, info lines too, around the time it was seen. The lines are redacted on the servers.",
      fetch: "Fetch this request's lines from every server",
    },
  },
};
