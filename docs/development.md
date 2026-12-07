# Local development

How to run the admin console on your own machine and run the checks a pull request must pass.
For a server, read [Installing the admin console](install.md).

## What you need

- Node.js exactly as `.nvmrc` says (CI takes the same, see [Agreed versions](#agreed-versions)) and pnpm through corepack. Node 26 doesn't ship
  corepack any more: `npm install -g corepack@0.36.0 && corepack enable` gives you the pnpm that
  `package.json` names.
- A PostgreSQL 17 with pgvector and the portal's database. The easiest way is the portal's own
  development setup ([its local development guide](https://github.com/example-org/academy-portal/blob/main/docs/development.md)),
  because the console works on the portal's core schema. The console needs no Redis.

## Start it

```bash
corepack pnpm install
corepack pnpm dev        # web app on http://localhost:3002, API on :4100, served together under one host
```

The API reads `apps/api/.env` if there is one; every setting is in [configuration.md](configuration.md).
Which development keys hold on your machine, and why never on a server: [development-keys.md](development-keys.md).
Add the first member of the platform team with
`corepack pnpm --filter @academy-admin/api staff add <email> "<name>" [role,role]`. It prints a start
password once. The console asks them to choose their own password and set up their second
step at the first sign-in.

## How it is laid out

```
apps/api     Fastify: the console's API under /api, its MCP endpoint, the platform jobs it inserts;
             its migrations (schema admin) in apps/api/migrations
apps/web     Next.js: the console's pages; all texts in apps/web/src/lib/i18n/en/
db/          The snapshot of the portal's core schema the tests run on (core-schema.sql)
deploy/      update.sh, the database roles, the nginx site, the maintenance page, the release's settings
docker/      The Docker Compose installation, alone or behind the portal's Caddy
docs/        The install guide, the settings, the development keys and the platform handbook
scripts/     The core-schema snapshot, the licence check, the release scripts and the public export
```

Where code goes inside `apps/api` and `apps/web`, and how to add an area: [apps/api/README.md](../apps/api/README.md), [apps/web/README.md](../apps/web/README.md).

## The portal's core schema

The tests do not need a running portal. They load the portal's core schema from
`db/core-schema.sql` into a fresh database, then apply the console's own migrations. The snapshot
is made, never written by hand: `scripts/core-schema.sh <portal checkout>` runs the portal's
migrations of that checkout on a scratch database and dumps the result, with the portal commit in
the file's head. Make it anew whenever the portal's migrations change what the console reads. When the console needs a newer core schema, make it from a newer portal and raise
`CORE_SCHEMA_MIN` in `apps/api/src/config.ts`. That setting is also how an installation refuses
to start on a portal that is too old.

## Checks

```bash
corepack pnpm format:check   # Prettier; `corepack pnpm format` formats
corepack pnpm lint           # Oxlint
corepack pnpm typecheck
TEST_DATABASE_URL=postgres://academy:academy@localhost:5432/academy_admin_test corepack pnpm test
corepack pnpm build
node scripts/release/migration-classes.mjs --check
node scripts/licence-check.mjs
corepack pnpm audit --prod --audit-level high
```

`TEST_DATABASE_URL` names a superuser of a PostgreSQL 17 with pgvector; the tests drop and make that
database anew. They run as the console's own database roles, as created by
`deploy/database-role.sql`, so a missing grant fails a test rather than a production deploy.

## Agreed versions

Node, pnpm, every container image and every pinned tool are in `versions.json`: Node exactly as `.nvmrc`, pnpm as
`packageManager` in `package.json`, each image by its digest (the versions bench, the portal's ADR 0525). CI's step
**Versions are the agreed ones** (`node scripts/versions-check.mjs`) fails on anything that floats (a major only, a
tag without a digest, `:latest`) or differs from the list. A version changes only after the owner approved it, in a
pull request of its own:

1. Try it in a candidate run: start CI by hand (workflow_dispatch) with the input `candidate`, for example
   `{"node": "26.15.0"}` or `{"images": ["caddy:2.12@sha256:…"]}`. The run's working copy takes it, nothing is
   committed, and its last step, **Candidate report**, says how the run went.
2. Show the owner the report. With the approval, change `versions.json` and the files it names in one pull request.

Before a push, `bash scripts/pre-push-check.sh` checks the change with the agreed Node and pnpm and prints the report
the push is agreed with (a: the newest main is in, b: the kinds of change, c: format, lint, typecheck, versions,
migrations, d: dependencies, e: the tests of the change: changed or new test files and those next to, importing or
naming a changed file). One test run per change (the portal's ADR 0539): the pull request's CI runs the rest, a push
to main only builds, lints and typechecks, and every night main runs all tests. `--full` runs CI's steps here. What
runs for which change is in `scripts/pre-push.conf`.

## The platform handbook

A changed or new page of the console gets its part in the
[platform handbook](handbooks/platform/README.md) in the same pull request. The handbook is public,
like the code. It never holds secrets, server addresses or anything else that only one installation
should know.

## The public copy

Development happens in the project's own Git repository; the public repository on GitHub has a
history of its own, one commit per export, as the portal's does (its ADR 0180):

- `PUBLIC_AUTHOR='Name <email>' scripts/public-export.sh [<commit>]` builds the next public commit
  as `refs/public/main` without pushing (a dry run);
- `PUBLIC_AUTHOR='Name <email>' scripts/public-export.sh <commit> <remote>` builds it on the
  remote's main and pushes it.

`PUBLIC_AUTHOR` is the public commits' author and committer; the script stops without it. Paths that
must not be public go into the script's `EXCLUDE` list; today that is only `.claude/` and `.local/`,
as a guard. GitHub runs `.github/workflows/ci.yml` on the public copy; the project's own CI is in
`.gitea/workflows/`, which GitHub ignores, as Gitea ignores `.github/` while `.gitea/` exists.
