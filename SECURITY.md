# Security

## Reporting a vulnerability

Please report vulnerabilities privately, not in a public issue. Use **Report a vulnerability** on
the repository's **Security** tab (GitHub private vulnerability reporting).

Include what you found, how to reproduce it, and what an attacker could do with it. We confirm
receipt within five working days, keep you informed while we fix it, and credit you in the
release notes unless you'd rather not be named.

Findings in the console are treated with priority. This includes ways around the second step, the
roles of the platform team, the session cookie, the MCP endpoint, or the separation from the
portal's accounts and database roles.

Please don't access other people's data, disrupt a service, or keep data you came across while
testing. Test against your own installation ([docs/install.md](docs/install.md)).

## Supported versions

The console is in a public beta. Fixes go into `main` and the next beta release, and there are no
maintained older versions yet. Run the console release that matches your portal: the console
starts only on a portal whose core schema is as new as it needs (`CORE_SCHEMA_MIN` in
`apps/api/src/config.ts`).

## Running your own installation

Whoever runs the console is responsible for its server, secrets and updates:

- Keep it on the latest release, and give each team member only the roles they need.
- Keep the console's environment file and the database roles' passwords out of any repository.
- Back up `ADMIN_DATA_KEY` from the console's settings: the team's authenticator secrets can't be
  read without it ([docs/install.md, "Running it"](docs/install.md#running-it)).
- Restrict who can reach the console's host where you can, for example to your team's network.
  The sign-in is strong, and a smaller audience makes it stronger.
