<h1 align="center">Academy admin console</h1>

Developed by **inidin OÜ**. [About inidin](https://www.i3-innovation.com/en) · [Academy project](https://www.inidin.academy) · [Source repositories](https://github.com/inidin-OU).

These links identify the project and its creators. Each self-hosted installation uses its own operator details, domains, infrastructure, provider accounts and credentials. Starting prices and budgets are zero; configure your own values before publishing offers.

<p align="center">
  <strong>The control room of an Academy installation.</strong><br>
  Operation, support, courses, AI, finance and the team, behind its own sign-in, apart from the learning platform.
</p>

<p align="center">
  <a href="LICENSE"><img alt="Licence: AGPL-3.0-only" src="https://img.shields.io/badge/licence-AGPL--3.0--only-1a3865"></a>
  <img alt="Status: public beta" src="https://img.shields.io/badge/status-public%20beta-0f8f8f">
  <a href="docs/handbooks/platform/en/overview.md"><img alt="Platform handbook" src="https://img.shields.io/badge/docs-platform%20handbook-1a3865"></a>
</p>

<p align="center">
  <a href="https://www.i3-innovation.com/en">Website</a> ·
  <a href="https://github.com/inidin-OU/academy-portal">Portal</a> ·
  <a href="docs/install.md">Install</a> ·
  <a href="docs/handbooks/platform/README.md">Platform handbook</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="SECURITY.md">Security</a>
</p>

---

Every Academy installation has a team that runs it. That team keeps the servers healthy and
answers tickets. It moderates content, sets prices, chooses AI models and pays out sellers. The
admin console is where it does all of this, across every organisation on the platform.

The console belongs with the [Academy portal](https://github.com/inidin-OU/academy-portal)
and runs beside it. It is a separate application on purpose: the most powerful accounts of an
installation never share a sign-in, a session or a line of code with the platform its users see.

The console is part of the Academy projects developed by **inidin OÜ**. Every installation sets
its own product name and logo on the Operator page; the default name is "Academy".

> [!NOTE]
> The console is in a **public beta**, together with the portal. It is in English. Its texts are
> in one catalogue (`apps/web/src/lib/i18n/en/`), so another language is another catalogue.

## What the team does here

| Area | What the team manages |
|---|---|
| **Overview and watch** | What needs attention, server and service health, logs by kind, maintenance windows |
| **Operation** | Operator data and legal texts, mail, age groups, organisations, proxies, the code lab, beta codes, Content Credentials |
| **Support** | People search, messages and announcements, the platform's ticket queue, moderation and DSA statements of reasons |
| **Courses** | The course factory's kits and runs, the standard material list, knowledge sources and web search |
| **AI** | Providers, models and their prices, tasks, the learning companion's model catalogue, DeepL |
| **Finance** | Payments and payment providers, plans and add-ons, Pro, vouchers, marketplace payouts |
| **Team** | The platform team's accounts with combinable roles, each opening only its areas, and their own MCP access |

Each area is explained page by page in the [platform handbook](docs/handbooks/platform/README.md),
which the console also shows under **Help**. Each team member sees only the pages their roles open.

## Built as a security boundary

- **Shares only the database.** No shared code and no calls to the portal's API (ADR 0261 in the
  portal's repository). Work that needs the portal's services goes through platform jobs, which the
  portal carries out.
- **A schema and roles of its own.** The team's accounts, sessions and audit log live in the schema
  `admin`, migrated only from here. Two database roles split the console's own data from the portal
  tables it manages. The portal's role has no rights on `admin`
  ([docs/install.md, "The database part"](docs/install.md#the-database-part)).
- **Its own sign-in.** A password plus a second step nobody skips (an authenticator app or a
  passkey), or passwordless sign-in with a passkey. The session cookie is httpOnly,
  `SameSite=Strict` and bound to the console's host. A portal account never signs in here, and a
  console session never works in the portal.
- **Its own MCP endpoint.** Assistants act with a team member's rights. Tokens of the portal are
  never valid here.
- **Distrust by default.** The console treats what it reads from the shared database as untrusted
  input.

## Getting started

| You want to… | Start here |
|---|---|
| **install it** | [Installing the admin console](docs/install.md): `sudo ./install.sh` from this checkout, first, before the portal. Tested with Node 26.14.0 (`versions.json`). |
| **learn the console** | the [platform handbook](docs/handbooks/platform/README.md) |
| **work on the code** | [Local development](docs/development.md) |
| **look up a setting** | [docs/configuration.md](docs/configuration.md): every setting the API reads, with its default |

**Built with** TypeScript on Node.js 26, Fastify 5, Next.js and React, PostgreSQL 18 and pnpm
workspaces.

## The Academy projects

| Repository | Purpose |
|---|---|
| [portal](https://github.com/inidin-OU/academy-portal) | The learning platform, its API and the docs site |
| **admin** (this one) | The admin console of the team that runs an installation |
| [learning-companion](https://github.com/inidin-OU/academy-learning-companion) | The companion project for local learning and on-device AI; application code not yet public |
| [lab-node](https://github.com/inidin-OU/academy-lab-node) | Isolated environments for coding exercises and interactive sessions |

How the projects meet: [developing and integrating](https://github.com/inidin-OU/academy-portal/blob/main/docs/developers/quickstart.md)
in the portal documentation, and the console's contracts with the portal,
[platform jobs](https://github.com/inidin-OU/academy-portal/blob/main/docs/platform-jobs.md) and
[database consumers](https://github.com/inidin-OU/academy-portal/blob/main/docs/database-consumers.md).

## Contributing and security

Contributions are welcome under the project's licence, signed off with the Developer Certificate of
Origin. See [CONTRIBUTING.md](CONTRIBUTING.md). Please report vulnerabilities privately, as
[SECURITY.md](SECURITY.md) describes. In the console a vulnerability weighs more than anywhere
else.

## Licence

[GNU Affero General Public License v3.0](LICENSE), `AGPL-3.0-only`.
