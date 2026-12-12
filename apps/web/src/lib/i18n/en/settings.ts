// The platform settings and the mail set-up (SMTP, Microsoft 365, the mail log).

/** Texts for the platform settings and the mail set-up. */
export const settingsTexts = {
  settings: {
    title: "Settings",
    intro: "The portal's switches. The portal reads them on every use: a change takes effect at once.",
    groups: { signup: "Sign-up", signIn: "Sign-in", safety: "Safety" },
    tabs: {
      access: "Sign-up and sign-in",
      safety: "Safety",
      defaults: "Defaults",
      files: "Knowledge files",
      factory: "Course factory",
    },
    betaOpens: "Open during the closed beta, with a beta code.",
    flags: {
      signupOrganisations: { label: "New organisations", hint: "Anyone may register an organisation." },
      signupStudents: { label: "Free learners", hint: "Anyone may sign up as a learner without an organisation." },
      betaMode: {
        label: "Closed beta",
        hint: "Organisations and free learners may sign up whatever the two switches above say, but only with an unused beta code (Settings → Beta codes). Each code opens one registration; after it the account works like any other.",
      },
      magicLink: { label: "Sign-in links by email", hint: "A link instead of a password." },
      passkeys: { label: "Passkeys", hint: "Sign-in with a device's passkey." },
      oauth_google: { label: "Google", hint: "Sign-in with a Google account." },
      oauth_microsoft: { label: "Microsoft", hint: "Sign-in with a Microsoft account." },
      oauth_github: { label: "GitHub", hint: "Sign-in with a GitHub account." },
      orgSignIn: {
        label: "Company sign-ins",
        hint: "Organisations may set up their own Entra, Google or OIDC sign-in.",
      },
      twoFactorForAdmins: {
        label: "Second step for organisation admins",
        hint: "Global admins of organisations must set up a second step.",
      },
      minorAssessment: {
        label: "Age check for minors",
        hint: "The portal asks for the age group and protects minors.",
      },
    },
    ltiKey: {
      title: "LTI tool key",
      intro:
        "The key the Academy signs its LTI messages with (LTI 1.3, RS256). Renew it when it may have leaked, or on a schedule. The old keys stay in the tool's key list (JWKS), so learning platforms that read it keep working; the portal signs with the new key within ten minutes. The platform's audit log records it with your name.",
      renew: "Renew the LTI tool key",
      confirmTitle: "Renew the LTI tool key?",
      confirmHint:
        "The portal makes a new signing key and uses it from now on. Learning platforms that cache the Academy's keys pick up the new one from the key list; nothing else changes.",
      done: "New key {kid} (before: {previous}).",
      showJob: "Show the job",
    },
    lmsGuests: {
      title: "Limits per visit for guests from other learning platforms",
      intro:
        "People who open a course from another organisation's learning platform (cmi5 or LTI) are guests: they have no account of their own, and the portal counts what one visit uses. These limits apply to every such visit, on every organisation; the portal reads them at once.",
      aiRequests: {
        label: "AI questions",
        hint: "Questions to the course's AI help in one visit (0 to 10,000; 0 turns it off for guests).",
      },
      voiceMinutes: {
        label: "Read-aloud minutes",
        hint: "Minutes of read-aloud and speech in one visit (0 to 10,000).",
      },
      save: "Save limits",
    },
    agentKits: {
      title: "Material kits made by AI agents",
      intro:
        "Trainers can let their AI agent (MCP) create topics and versions of material kits. So that a runaway agent can't flood an organisation, the portal stops agents at these numbers per organisation and 24 hours; people working in the course studio aren't counted. The portal reads them at once.",
      topicsPerDay: {
        label: "Topics per day",
        hint: "New topics agents may create per organisation in 24 hours (0 to 100,000; 0 stops agents creating topics).",
      },
      versionsPerDay: {
        label: "Versions per day",
        hint: "New versions of topics agents may create per organisation in 24 hours (0 to 100,000; 0 stops them).",
      },
      save: "Save limits",
    },
    files: {
      title: "Files of knowledge sources",
      intro:
        "Before the portal reads a file an organisation's knowledge source sends, its bytes must match its name, it is scanned for malware and nothing in it may run. These limits say how large it may be. The portal reads them within half a minute; files past them are refused and named in the organisation's documents list.",
      maxFileMb: {
        label: "Largest file (MB)",
        hint: "Never above the portal server's own ceiling (KNOWLEDGE_MAX_FILE_MB).",
      },
      maxUnpackedMb: {
        label: "Office file unpacked (MB)",
        hint: "What a Word, PowerPoint or Excel file may unpack to: guards against zip bombs.",
      },
      maxEntries: { label: "Parts of an Office file", hint: "How many parts its zip may hold." },
      maxImageMegapixels: {
        label: "Picture size (megapixels)",
        hint: "Pixels of a picture in millions: guards against decompression bombs.",
      },
      maxPictures: {
        label: "Pictures described per document",
        hint: "How many different pictures of one document, or stills of one film, the organisation's model describes (each is one call on its AI budget). 0 describes none.",
      },
      maxMediaMinutes: {
        label: "Longest recording (minutes)",
        hint: "Recordings and films longer than this aren't heard: guards the organisation's speech recognition minutes.",
      },
      maxBatchFiles: {
        label: "Files per upload",
        hint: "How many files one upload in the browser takes at once (a folder or a selection).",
      },
      maxBatchMb: {
        label: "Size per upload (MB)",
        hint: "How much one upload in the browser takes at once, all files together.",
      },
      maxTextMb: {
        label: "Largest text or CSV file (MB)",
        hint: "Text, Markdown, CSV and TSV. They are read in blocks, so 10 GB is fine; the organisation's storage still applies.",
      },
      maxOfficeMb: {
        label: "Largest Office file (MB)",
        hint: "Word, PowerPoint, Excel and OpenDocument spreadsheets.",
      },
      maxPdfMb: { label: "Largest PDF (MB)", hint: "PDFs are read in batches of 50 pages." },
      maxPdfPages: {
        label: "Pages of a PDF read",
        hint: "Pages past this aren't read; the document says how many were left out.",
      },
      largeFileMb: {
        label: "Large file from (MB)",
        hint: "Office files and PDFs from this size go to the document reader for large files where the server has one (20 GB of memory or more), with a longer deadline.",
      },
      maxUnpackedTableMb: {
        label: "Spreadsheet unpacked (MB)",
        hint: "What an Excel or OpenDocument spreadsheet may unpack to. Big tables unpack far beyond documents; the ratio check against zip bombs still applies.",
      },
      vectorRowsPerSheet: {
        label: "Rows of a sheet with vectors",
        hint: "Sheets with more rows are found by full text only (IDs, names, numbers); their profile keeps its vector. 0: no rows get vectors.",
      },
      maxRowsPerSheet: {
        label: "Rows of a sheet kept",
        hint: "Rows past this aren't kept; the document says how many were left out.",
      },
      scanBlockMb: {
        label: "Malware scan block (MB)",
        hint: "Files past the scanner's own limit (100 MB) are scanned in blocks of this size: Office files part by part, text files block by block. Keep it under the scanner's limit.",
      },
      defaults: "Default: {value}",
      save: "Save limits",
    },
    factory: {
      title: "Course factory",
      intro:
        "How many jobs of the course factory run at the same time. Each works on one block; more at once finish a topic sooner at the same cost per block, with more calls to the AI providers at once. The portal reads the number within half a minute; jobs above a lower number end after their current step.",
      workers: { label: "Jobs at once", hint: "1 to 4; never more than the portal server allows (COMMONS_WORKERS)." },
      consensus: {
        title: "Statements without a source",
        intro:
          "When no usable source proves a statement (not about the law: that always needs a source), the providers set for “Course studio: third review” judge it blind, never the provider that wrote the block. It counts as proven when enough of them agree and, with the search on, a short web search doesn't contradict them. The search's hits only check the models: they never become the statement's source and are not kept.",
        voters: "Providers asked",
        agree: "Of them must agree",
        search: "Check with a web search (needs a search account)",
        hint: "Default: {agree} of {voters}, with the search. Fewer providers set than asked, or the search switched on without a search account: the statement stays open for a reviewer.",
      },
      save: "Save",
    },
    defaults: {
      organisation: {
        title: "Organisations' default limits",
        intro:
          "What an organisation gets unless it is given its own under Organisations. The portal applies a change within a minute. Until it is saved here, the defaults hold; install.sh --portal-settings takes the portal's former AI_DAILY_TOKEN_BUDGET, AI_USER_RPM and KNOWLEDGE_DEFAULT_MAX_* over once.",
        aiDailyTokens: { label: "AI tokens a day", hint: "Per organisation, all its people together." },
        aiUserRequestsPerMinute: {
          label: "AI requests per person and minute",
          hint: "Above it, the person waits a moment.",
        },
        knowledgeDocuments: { label: "Knowledge documents", hint: "Documents its knowledge sources may hold." },
        knowledgeStorageMb: { label: "Knowledge storage (MB)", hint: "What the passages of its documents may take." },
        knowledgeFileReadsPerDay: {
          label: "Knowledge files read a day",
          hint: "Files the portal reads for it in a day.",
        },
        save: "Save",
      },
      catalog: {
        title: "Public catalogue",
        intro:
          "Whose public courses the portal's start page and catalogue show: one organisation's (by its address name), or every organisation's. The portal applies a change within a minute. Until it is saved here, the defaults hold; install.sh --portal-settings takes the portal's former PUBLIC_CATALOG_ORG over once.",
        slug: "Organisation",
        all: "Every organisation's public courses",
        save: "Save",
      },
      lab: {
        title: "Lab policy",
        intro:
          "Who may run code in the lab, and how much. Free learners are people with a platform account of their own (the public catalogue). The portal applies a change within a minute. Until it is saved here, the defaults hold; install.sh --portal-settings takes the portal's former LAB_EXTERNAL_LEARNERS, LAB_DAILY_RUNS_PER_USER and LAB_MAX_ACTIVE_PER_USER over once.",
        externalLearners: {
          label: "Free learners may run code",
          auto: "Once a remote lab node of the shared pool is up, and then only there (recommended)",
          true: "Always, also on the platform's own server",
          false: "Never",
        },
        dailyRunsPerUser: { label: "Runs a person may start a day", hint: "In 24 hours." },
        maxActivePerUser: { label: "Runs a person may have at once", hint: "Queued or running." },
        save: "Save",
      },
    },
    signInApps: {
      title: "Sign-in apps",
      intro:
        "The platform's apps at Google, Microsoft and GitHub, which the switches above use: each app's client id and secret, as the provider's developer console shows them, with the address to enter there for the return after signing in. The secret is sealed and never shown again; leave it empty to keep it. The portal reads a change within a minute. Without an app here nobody signs in with that provider; install.sh --portal-settings takes the portal's former OAUTH_* over once.",
      google: "Google",
      microsoft: "Microsoft",
      github: "GitHub",
      configured: "set up",
      missing: "not set up",
      clientId: "Client ID",
      clientSecret: "Client secret",
      secretKept: "kept; type a new one to replace it",
      tenant: "Directory (common, organizations, consumers, a tenant id or a domain)",
      redirect: "Return address to enter at the provider:",
      save: "Save",
      remove: "Remove",
      removeConfirm:
        "Remove this sign-in app? People can no longer sign in with this provider until a new one is saved.",
    },
    sourceAgent: {
      title: "Source agent",
      intro:
        "The topic kits' source agent looks for sources on its own, on the platform's AI: verify jobs find sources for the statements of a topic's blocks, scout jobs look at topics nobody looked at for a month. Here is what each may spend a month. Switched off, it starts neither; jobs under way finish, and the source register's upkeep goes on. The portal reads it within a minute. Until it is saved here, the defaults hold; install.sh --portal-settings takes the portal's former KIT_VERIFY_MONTHLY_EUR and KIT_SCOUT_MONTHLY_EUR over once.",
      enabled: "The source agent may start jobs",
      verifyMonthlyEur: { label: "Verify jobs a month (€)", hint: "0 to 1000. 0: no verify jobs." },
      scoutMonthlyEur: { label: "Scout jobs a month (€)", hint: "0 to 1000. 0: no scout jobs." },
      defaults: "Default: on, {verify} € and {scout} € a month.",
      save: "Save",
    },
  },
  mail: {
    title: "Mail",
    intro:
      "All of the platform's mail: one SMTP server or Microsoft 365 and the sender, which the portal, the website and this console each use themselves, and how answers to tickets come back. A change reaches them within 30 seconds, without a restart.",
    tabs: { sending: "Sending", applications: "Applications", answers: "Answers" },
    routeChoice: "How the platform sends",
    routeName: { smtp: "An SMTP server", m365: "Microsoft 365" },
    route: { smtp: "the SMTP server", m365: "Microsoft 365" },
    routeHint: {
      smtp: "Every application connects to one SMTP server, signed in with its user name and password. TLS is required; only a server in the private network may be reached without it.",
      m365: "Every application sends through Microsoft Graph as an Entra ID app with the Mail.Send application permission.",
    },
    effective: {
      route: "The applications send through {route}.",
      nothing: "Nothing saved yet: no application can send mail (sign-in links, invitations and notices wait).",
      notReady: "The saved way can't send: {reason}.",
    },
    noKey:
      "The console can't seal the mail's secrets: its MAIL_SETTINGS_KEY is missing. Saving works without new passwords or secrets; nothing can send until it is there.",
    resealPending:
      "The mail's secrets are still sealed with the console's old key: the console seals them again with MAIL_SETTINGS_KEY at its next start (both keys must be in their files in /etc/academy/keys).",
    notSet: "Not set",
    secretKept: "Unchanged",
    secretSet: "secret set",
    secretMissing: "no secret",
    host: "Server",
    port: "Port",
    tlsMode: "TLS",
    tls: {
      implicit: "TLS from the start (usually port 465)",
      starttls: "STARTTLS, required (usually port 587)",
      none: "No TLS (this machine only)",
    },
    tlsRequired: "TLS is required for a server that isn't on this machine: this can't be saved.",
    tlsNoneWarning:
      "Without TLS the password and every message travel in the clear. Only for a relay on this machine (localhost, 127/8, ::1).",
    tlsLocal:
      "A server on this machine: the connection never leaves it. A local relay such as Postfix usually takes mail without TLS and refuses STARTTLS, so No TLS is chosen; choose STARTTLS only if the relay offers it.",
    username: "User name",
    password: "Password",
    smtpHint:
      "The password is sealed at once and never shown again; leave it empty to keep the one saved. Without a user name the server is used without signing in. The certificate is always checked, and the server must offer TLS 1.3 (the platform connects with TLS 1.3 only, for the post-quantum key exchange).",
    m365: {
      tenantId: "Tenant (directory) ID",
      clientId: "Application (client) ID",
      sender: "Mailbox to send from",
      clientSecret: "Client secret",
      hint: "The secret is sealed at once and never shown again; leave it empty to keep the one saved.",
    },
    authservId: "DMARC check's authserv-id",
    mxOk: "its mail exchanger points here.",
    mxWrong: "its mail exchanger doesn't point here yet.",
    fromAddress: "Sender address",
    fromName: "Sender name",
    savedAt: "Saved {at}",
    nothingSaved: "Nothing saved yet",
    test: "Send a test to me",
    testing: "Sending…",
    testSent: "The console sent the test through {route}. Look in your inbox.",
    testFailed: "The test couldn't be sent: {reason}",
    check: "Check the connection",
    checking: "Connecting…",
    checkOk:
      "The console reached the SMTP server the way the portal, the website and the console will (TLS as set, sign-in). Nothing was sent.",
    checkFailed: "The SMTP server doesn't take a connection the way the applications will connect: {reason}",
    failing: "{app} can't send mail (since {at}): {reason}",
    hint: {
      starttls_missing_local:
        "The server on this machine offers no STARTTLS (a local Postfix without TLS answers 502). Under Sending, set TLS to “No TLS (this machine only)” and save: nothing else needs to change.",
      starttls_missing:
        "The server offers no STARTTLS on this port. Use its submission port: usually 587 with STARTTLS, or 465 with TLS from the start.",
      not_tls_from_start:
        "The server doesn't speak TLS from the start on this port. Choose STARTTLS (usually port 587), or the port it uses for TLS from the start (usually 465).",
      tls_too_old:
        "The server offers only TLS 1.2 or older. The platform connects with TLS 1.3 only, so that a recording of the mail can't be opened later with a quantum computer: ask the provider for TLS 1.3, or use another server or Microsoft 365.",
    },
    apps: {
      intro:
        "Each application sends by itself and notes here when its last message went out, or why the last one didn't. Nothing of a message's content or its recipient is kept.",
      name: { console: "Admin console", portal: "Portal", site: "Website" },
      unknown: "Nothing reported yet",
      ok: "Sent {at}",
      failing: "Failing since {at}",
      route: "Way",
      lastOk: "Last sent",
      lastError: "Last failure",
      reason: "Reason",
    },
    answers: {
      choice: "How answers come back",
      mode: {
        off: "Off",
        imap: "A mailbox over IMAP",
        m365: "A Microsoft 365 mailbox",
        maildir: "A mail server on this machine (Maildir)",
      },
      hint: {
        off: "Ticket emails carry no reply address; people answer on the ticket's page.",
        imap: "The console reads the mailbox every minute over IMAP with TLS (port 993) and deletes each mail it read.",
        m365: "The console reads the mailbox through Microsoft Graph with the app under Sending → Microsoft 365 (it needs Mail.ReadWrite). Exchange Online has no IMAP with a password.",
        maildir:
          "A mail server you install on this machine delivers the answers into a Maildir; the console reads and deletes them there. Nothing is installed for you: the steps below say what it needs.",
      },
      address: "Address answers go to",
      addressHint: "Reply addresses are plus addresses of it, e.g. {example}: the mailbox must take them.",
      authservHint:
        "Only mails whose Authentication-Results of that server say dmarc=pass count (for Microsoft 365 without one: Exchange's own header).",
      maildir: "Maildir folder",
      save: "Save answers",
      saved: "Saved. The console reads the mailbox within a minute.",
      off: "Answers by email are off.",
      notYet: "Not read yet: the console reads the mailbox within a minute.",
      round: "Last read {at}: {taken} answers taken, {refused} refused (the Log names why, without their content).",
      error: "The last read failed ({at}): {error}",
      local: {
        title: "The mail server on this machine",
        meta: "A prerequisite you install: MX, port 25, Maildir, rights, DMARC",
        mx: "Point MX at this machine",
        mxBody:
          "The address's domain (or a subdomain for answers) gets an MX record to this machine; port 25 open inbound.",
        server: "Install a mail server",
        serverBody:
          "Postfix, Sendmail or another: it delivers the address and every plus address of it into the Maildir. docs/answers-by-email.md has a Postfix example.",
        rights: "Let the console read and delete",
        rightsBody: "The group academy-admin may read and delete in the Maildir:",
        milter: "Check DMARC",
        milterBody:
          "A milter such as rspamd or OpenDMARC adds Authentication-Results with its authserv-id and removes forged ones; enter that authserv-id above.",
      },
    },
  },
};
