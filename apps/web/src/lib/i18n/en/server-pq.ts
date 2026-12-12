// Server → Post-quantum (ADR 0035): which connections use the post-quantum key exchange.

/** Texts for the server page's tab Post-quantum. */
export const serverPqTexts = {
  serverPq: {
    intro:
      "Every connection our servers make or accept, and whether it uses the post-quantum key exchange X25519MLKEM768. A connection without it is a warning to catch up on, not an error: some providers can't do it yet. The console records its own and the portal's handshakes all the time and tries every endpoint once an hour.",
    portalOutdated:
      "The portal doesn't record its handshakes yet (update it first): only the console's own connections and the hourly checks are shown.",
    none: "Nothing recorded or checked yet. The first check runs a few minutes after the console starts.",
    checked: "Checked {at}",
    notChecked: "Not checked yet",
    lastSeen: "last {at}",
    summary: {
      pq: "{count} post-quantum",
      warning: "{count} to catch up",
      unknown: "{count} unknown",
    },
    status: { pq: "Post-quantum", warning: "Catch up", unknown: "Unknown" },
    sections: { internal: "Internal", external: "External", incoming: "Incoming" },
    sectionMeta: "{count} connections · {warnings} to catch up",
    sectionHints: {
      internal: "Our components to our own servers: the database, Redis, the host probes and the lab nodes.",
      external: "Our components to third parties: sign-in, AI, translation, payments, keys and mail.",
      incoming: "Connections to our endpoints: the public addresses, the console, its update port, media and SSH.",
    },
    reasons: {
      hybrid: "Uses the post-quantum key exchange.",
      used_classic: "The handshakes used {group}, not the post-quantum exchange.",
      peer_classic: "The peer offers only {group}: it has to catch up.",
      no_answer: "The check got no answer ({detail}).",
      media_dtls: "Live media run over DTLS-SRTP, which has no post-quantum exchange yet.",
      turn: "The TURN relay passes media already encrypted end to end; its own TLS isn't checked.",
      mail: "Outgoing mail uses STARTTLS with what the receiving server offers; that isn't checked.",
      ssh_mlkem: "sshd offers a post-quantum key exchange (ML-KEM or sntrup761).",
      ssh_classic: "sshd offers no post-quantum key exchange.",
      ssh_unknown: "The server's probe doesn't report sshd's key exchange yet.",
    },
    browsers: "Old browsers may still fall back to a classic group.",
    components: {
      console: "Console",
      api: "Portal API",
      relay: "Relay",
      connector_host: "Connector host",
      edge: "Public address",
      update_listener: "Update port",
      livekit: "LiveKit media",
      turn: "TURN",
      postfix: "Postfix",
      ssh: "SSH",
    },
  },
};
