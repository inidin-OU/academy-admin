// The server pages: the status of the machines, the audit log and the application logs.

/** Texts for the server status page, the audit log and the application logs. */
export const serverTexts = {
  server: {
    title: "Server",
    intro:
      "Every server of the installation: the console reads each server's host probe every five minutes, against the limits that open a ticket. A server with no sample for {minutes} minutes counts as silent.",
    alert: "{metric} on {host}: {value} (limit {limit}) since {since}",
    serviceAlert: "{service} on {host} since {since}",
    portalWarnings: {
      title: "The portal warns",
      platformTablesInBothSchemas:
        "The operator's tables {tables} are in the schemas public and platform at once. The portal reads the copy in public, the console the one in platform: compare both, keep the right rows in platform and drop the copy in public before the next update (portal ADR 0449).",
    },
    ticket: "ticket {number}",
    checked: "Checked {at}",
    levels: { ok: "All good", warning: "Keep an eye on it", critical: "Act now", stale: "No word from the server" },
    levelHints: {
      ok: "Every value is well under its limit.",
      warning:
        "A value is past 80 % of its limit. Nothing to do yet; if it keeps rising, plan for it (a bigger disk, more memory, a second machine).",
      critical:
        "A value passed its limit, a server doesn't answer or a service failed; the console opened a ticket for the platform team. Look at it now.",
      stale:
        "The console has read no server for a while, or none yet: check the console's API (journalctl -u academy-admin-api) and its probe certificate.",
    },
    reasons: {
      metric: "{metric}{detail} on {host}: {value} (limit {limit})",
      service: "{service} on {host}",
      stale: "{host}: last sample {at}",
      connections: "Database connections: {value} (limit {limit})",
      unreachable: "{host} ({address}) doesn't answer since {since}",
      unit: "{unit} failed on {host}",
      redis: "Redis doesn't answer over TLS ({host})",
      dataDir: "Data disk {dir} on {host}: only {free} free",
      dataFolder: "{folder} on {host} isn't on the data disk",
    },
    chips: { ok: "OK", warning: "Watch", critical: "Act now", stale: "Silent" },
    hosts: "Servers ({count})",
    noHosts: "No server has sent a sample yet.",
    roles: { portal: "Portal", admin: "Console", web: "Website", db: "Database", lab: "Lab node", live: "Live" },
    labNode: "lab node {name}",
    reachable: "Answers",
    unreachable: "Doesn't answer since {since}: {error}",
    lastAnswer: "values below from {at}",
    probeHint:
      "Check the server, port 9100 in its firewall (only from the console's server) and its probe: systemctl status prometheus-node-exporter. A new server needs the probe once: copy the portal checkout's deploy/host-probe/install.sh and the console's /etc/academy/admin/host-probe/client.crt there and run: sudo bash install.sh --client-cert client.crt.",
    noProbeCert:
      "The console has no probe client certificate yet, so it reads no server. Its next update (deploy/update.sh) makes one in /etc/academy/admin/host-probe and names the servers of /etc/academy/roles.env; then every server needs the probe once (the install guide, the step on the host probes).",
    certChanged:
      "The probe shows another certificate than the one the portal pinned. Expected after the server was set up again; otherwise find out why before accepting it.",
    acceptCert: "Accept the new certificate",
    cpuBusy: "CPU busy over the last five minutes: {busy}",
    dbFacts: "PostgreSQL {version} · {size} · {connections} of {max} connections",
    redisUp: "Redis answers over TLS, with the database server's certificate",
    redisDown: "Redis doesn't answer over TLS: {error}",
    services: "Services",
    unitStates: {
      active: "running",
      failed: "failed",
      inactive: "stopped",
      activating: "starting",
      deactivating: "stopping",
    },
    releases: "Running:",
    dataDir: "Data disk {dir}",
    updates: {
      title: "Updates",
      meta: "{security} security · {all} in all",
      reboot: "restart due",
      reported: "As the server reported them {at} (once an hour, and soon after every package change).",
      components: "Outside Debian:",
      none: "Nothing to update: every package is at the newest version its sources offer.",
      package: "Package (source)",
      versions: "Now → offered",
      origin: "From",
      security: "security update",
      new: "new",
      more: "… and {count} more.",
      how: "Debian's security updates come in by themselves every day where the server's automatic updates are on. Install others from the tab Updates; the security watch checks which known advisories an update fixes.",
      noFacts:
        "This server's probe writes no package list yet, so its own packages go unwatched: run deploy/host-probe/install.sh on it again (with the same options as before).",
      unwatchedDatabase:
        "The database server {host} has no host probe the console reads: neither its state nor its packages (PostgreSQL, Redis, the system) are watched. Install the probe there (deploy/host-probe/install.sh) and name the server in roles.env (DB_ADDRS).",
    },
    certs: {
      title: "Certificates",
      meta: "{count} · {ending} ending within 14 days",
      daysLeft: "{days} days left",
      names: {
        probe: "Host probe",
        probe_client: "Console certificates it trusts",
        lab_ca: "Lab CA",
        lab_door: "Lab door",
        lab_dispatch: "Lab dispatch",
      },
      behind:
        "The console has a next probe certificate that this server's update helper hasn't fetched: after the switch its probe would refuse the console. Install the update helper there (deploy/host-probe/host-update.sh --install) or copy the console's client-ca.crt there and run deploy/host-probe/install.sh again.",
      how: "Each renews itself before its end (timers academy-host-probe-cert and academy-lab-ca). One with fewer than 14 days left opens a platform ticket.",
    },
    dataFolders: "Data folders",
    dataFoldersMeta: "{count} folders · {off} not on the data disk",
    onDataDir: "on the data disk",
    notOnDataDir: "not on the data disk",
    sampled: "Sampled {at}",
    stale: "No sample since {at}",
    cpus: "{cpus} CPUs",
    ram: "{total} memory",
    upFor: "up for {days} days",
    perCpu: "CPUs",
    usedOf: "{used} of {total}",
    freeOf: "{free} free of {total}",
    database: "Database",
    databaseLine: "{name} · PostgreSQL {version} · {size}",
    connectionsOf: "{connections} of {max}",
    largestTables: "Largest tables",
    rows: "{rows} rows",
    history: "Over time",
    period: "Period",
    periods: { day: "24 hours", week: "7 days", month: "30 days", year: "12 months" },
    since: "Samples are kept from {at} on; the period fills up as they come.",
    mean: "Mean",
    peak: "Peak",
    now: "Last",
    trendLabel: "{metric}: mean {mean}, peak {peak}",
    noHistory: "No samples in this period.",
    metrics: { load: "Load", memory: "Memory", disk: "Disk", connections: "Database connections" },
    tabs: {
      now: "Now",
      history: "Over time",
      database: "Database",
      restore: "Restore checks",
      installed: "Installed",
      updates: "Updates",
      pq: "Post-quantum",
    },
    installed: {
      intro:
        "What each server's applications and each lab node's images have installed: names and versions only, reported by every update and every image build. It is the list the security watch checks against the known advisories.",
      servers: "Servers",
      labs: "Lab images",
      noServers: "No server has reported yet. Each application reports after its next update.",
      noLabs: "No lab image has reported yet. A node reports an image's packages when it builds it.",
      apps: { portal: "Portal", admin: "Console", site: "Website" },
      components: "Components",
      packages: "Packages",
      filter: "Filter packages",
      filterPlaceholder: "Name, version or ecosystem",
      noMatch: "No package matches.",
      ecosystem: "Ecosystem",
      name: "Name",
      version: "Version",
      more: "The first {shown} of {count}; the filter finds the rest.",
      recorded: "reported {at}",
      active: "Active",
      older: "Older version",
      organisation: "Organisation's image",
    },
    restore: {
      settings: "Settings",
      on: "On",
      off: "Off",
      title: "Restore checks",
      intro:
        "Every month the server brings the newest backup back next to the running Academy, compares it and deletes it again. Each check has a protocol to download as evidence; it holds counts and yes or no only.",
      none: "No restore check yet. It runs once the server knows how to reach the backups (/etc/academy/restore-check.env, docs/backups.md, Checking a restore); `sudo academy-restore-check` on the server runs one at once.",
      switch: "Check the backups here",
      offHint:
        "Off: this installation checks its backups its own way. The server runs no restore check, and nothing about backups is reported here or by ticket.",
      onHint:
        "On: every month the server brings the newest backup of the system below back, compares it and deletes it again. A failed check, or none passed for 35 days, opens a ticket.",
      since: "On since {at}",
      system: "Backup system",
      systems: { borgmatic: "Borg with borgmatic", borg: "Borg", restic: "restic", commands: "Own commands" },
      systemHints: {
        borgmatic:
          "borgmatic's own configuration reaches the repository. The server's settings file names where the database dump lies in the archive (BORGMATIC_DUMP_PATH).",
        borg: "Borg 1 on its own. The server's settings file names the repository, the passphrase and where the database dump lies in the archive (BORG_REPO, BORG_PASSCOMMAND, BORG_DUMP_PATH).",
        restic:
          "The server's settings file names the repository, the password and where the database dump lies in the snapshot (RESTIC_REPOSITORY, RESTIC_PASSWORD_FILE, RESTIC_DUMP_PATH).",
        commands:
          "For any other system: the server's settings file names three commands of it (RESTORE_DB_CMD, RESTORE_FILES_CMD, RESTORE_BACKUP_TIME_CMD).",
      },
      unavailable: "The portal doesn't keep restore checks yet: update it first (its migration 0420).",
      status: { passed: "Passed", failed: "Failed", running: "Running" },
      triggers: { timer: "monthly timer", manual: "started by hand" },
      line: "{evidence} · {at} · {trigger}",
      backup: "backup of {at}",
      failedChecks: "Failed: {checks}",
      ticket: "ticket {number}",
      protocol: "Protocol",
    },
  },
  log: {
    title: "Platform log",
    all: "All",
    intro:
      "What the platform team did: in this console, to organisations (also in their own audit trail), and in the portal's platform area before the console.",
    at: "When",
    who: "Who",
    what: "What",
    where: "Where",
    sources: { console: "Console", organisation: "Organisation", portal: "Portal" },
    jobs: "Platform jobs",
    jobsIntro:
      "The newest jobs the console asked the portal for: it does them with its own mail, store and sessions, and enters what it did in the platform log.",
    jobStatus: { queued: "Waiting", running: "Running", done: "Done", failed: "Failed" },
  },
  /** The Logs area's pages of the console's own log (logs.ts in the API). */
  logs: {
    pages: {
      all: {
        title: "Console activity",
        intro:
          "Everything that happened in this console, newest first: sign-ins, changes, reading of people's data, the team's changes and MCP calls.",
      },
      changes: {
        title: "Changes",
        intro:
          "What the platform team changed in the console: settings, organisations, prices, AI, courses and everything else, without sign-ins, reading and MCP calls.",
      },
      "sign-ins": {
        title: "Sign-ins",
        intro:
          "Sign-ins to the console, failed ones too, with the address they came from, and every confirmation of a second step.",
      },
      access: {
        title: "Data access",
        intro:
          "Who in the platform team looked at, searched, listed or exported people's or organisations' data in the console.",
      },
      team: {
        title: "Team and rights",
        intro:
          "Who joined the team, whose roles changed, who was disabled, enabled, unlocked or reset, and every passkey and MCP token added or removed.",
      },
      mcp: {
        title: "MCP calls",
        intro: "Every tool an AI agent called through a team member's MCP token, with how it ended.",
      },
      jobs: {
        title: "Platform jobs",
        intro: "The newest jobs the console asked the portal for: it does them with its own mail, store and sessions.",
      },
      "ai-outages": {
        title: "AI outages",
        intro:
          "When every model of a task of the platform failed: per minute, task and chain, which models were given up, why and how often. Organisations' own AI is never here.",
      },
    },
    /** Logs → AI outages (the API's ai-outages.ts, the portal's ADR 0547). */
    aiOutages: {
      period: "Period",
      today: "Today",
      days: "Last {n} days",
      task: "Task",
      allTasks: "All tasks",
      provider: "Provider",
      allProviders: "All providers",
      reason: "Reason",
      allReasons: "All reasons",
      models: "Models given up, and why",
      times: "Times",
      last: "last at {at}",
      summary: "Failed calls in this period: {failures} (since {since}).",
      none: "No AI chain of the platform failed altogether in this period.",
      kinds: {
        chat: "streamed answer",
        json: "structured answer",
        transcription: "speech recognition",
        speech: "reading aloud",
        pronunciation: "pronunciation check",
      },
    },
    kinds: { changes: "Change", "sign-ins": "Sign-in", access: "Data access", team: "Team", mcp: "MCP" },
    everyone: "Everyone",
    words: "Words in the action or its details",
    search: "Search",
    when: "When",
    who: "Who",
    what: "What",
    from: "From",
    about: "to {name}",
    none: "Nothing logged here yet.",
    more: "Older entries",
    readOnly: "The logs only read: nothing in them can be changed or removed.",
    moreDetail: "Show the whole detail",
    lessDetail: "Show it in one line",
  },
};
