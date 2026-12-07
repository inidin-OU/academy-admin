# The console's API (`apps/api`)

Fastify and TypeScript: the console's API under `/api`, its MCP endpoint and the platform jobs it
gives the portal. This page tells you where code lives and how to add to it. The setup and checks are
in [docs/development.md](../../docs/development.md). The rules that keep the console apart from the
portal are in [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Where things are

`src/` is one flat folder. A file's name starts with its area, so that the files of an area sort
together. A file too big for the size limits gets a folder of the same name beside it (`finance.ts`
and `finance/`: the shared context, one routes file per topic); the file stays what the rest imports:

| Area (`access.ts`) | Route files (`<name>Routes`) | Their store, rules and catalogues |
|---|---|---|
| overview | `overview`, `account`, `handbook`, `mcp-tokens` | `organisation-count` |
| operations | `operations`, `operator`, `maintenance`, `mail`, `contracts`, `legal`, `dsa`, `erasures`, `providers`, `proxies`, `restore-checks`, `content-credentials`, `beta-applications`, `beta-codes`, `organisation-signups`, `companion-models`, `lab`, `mascot`, `slack`, `watch` | `server-probes`, `server-status`, `legal-texts`, `own-legal-texts`, `mail-send`, `mascot-alt`, `mascot-images`, `mascot-slots`, `mascot-texts`, `lab-catalog`, `fleet-export` |
| support | `tickets`, `ticket-file-route`, `people`, `messages`, `moderation`, `community`, `privacy`, `retention`, `org-mascots` | `ticket-file-link`, `ticket-mail`, `ticket-texts`, `ticket-types`, `org-audit` |
| courses | `kits`, `commons`, `creative`, `material`, `lab-references` | `kits-store`, `kits-catalog`, `kits-overview`, `commons-catalog`, `content-languages` |
| ai | `ai`, `site-assistant`, `site-assistant-knowledge`, `live-providers` | `ai-providers`, `ai-catalog`, `ai-setup`, `web-search` |
| finance | `finance`, `billing`, `addons`, `addon-invoices`, `marketplace`, `course-points` | `finance-ledger`, `finance-languages`, `marketplace-money`, `marketplace-documents`, `marketplace-terms`, `payment-providers`, `price-sync` |
| team | `team`, `logs` | `passwords`, `passkeys`, `totp` |

The portal's files kept here as exact copies (`copies.json`) keep the portal's names for their parts:
`mascot-slots.ts` has its alt texts in `mascot-slot-alts/`, the folder the portal has beside its
`mascot/slots.ts`, so the copied imports read the same in both repositories.

What every area uses:

- `app.ts` builds the server and registers every route file.
- `auth.ts`, `guard.ts` and `access.ts` handle sign-in, `guard(area, mode)` and who may read or act
  where.
- `db.ts` and `core-grants.ts` hold the database and what the console may touch in the portal's schema.
- `platform-jobs.ts` holds the orders to the portal.
- `config.ts`, `sealed.ts`, `limiter.ts` and `trust-proxy.ts` hold settings, sealed secrets and rate
  limits.
- `mcp.ts` and `mcp-tools.ts` are the MCP endpoint.
- `*-cli.ts` are the command-line tools of the install and update.

## Rules for new code

1. **A route file is thin.** It holds the area's zod schemas at the top and `<area>Routes(app, deps)`
   with one handler per route. Each handler checks the input, has `preHandler: guard(area, mode)` (or
   `watch`), calls the area's functions and answers.
2. **SQL and rules live beside it,** in `<area>-store.ts` (queries) and `<area>-<topic>.ts` (rules),
   as top-level functions. `kits.ts` with `kits-store.ts` is the example: the route file has no SQL.
   Older route files still have their SQL inline. When you change one of them for real, move what
   you touch.
3. **Never import from another area's route file.** What two areas share goes into a store or rules
   file.
4. **Every route has its guard,** and a test shows that a role without the area gets 403
   (CONTRIBUTING).
5. **The portal's data:** read only what `core-grants.ts` and the portal's
   `docs/database-consumers.md` allow. Ask the portal to act through a platform job, never by writing
   its tables.
6. **Errors** are `AuthError(status, code, message)` with a stable code. The web app words the code.
7. **Size:** a file stays under 500 lines and a function under 100 (`pnpm lint` checks it, the
   portal's ADR 0461). A long route file becomes `<area>.ts` plus `<area>-<part>.ts`, both registered
   in `app.ts`.

## Adding an area or a page

1. **API:** `src/<area>.ts` with `<area>Routes`, its store and rules beside it, registered in `app.ts`.
   A new area also goes into `AREAS` and `access` in `access.ts`.
2. **A migration** for the console's own data: `apps/api/migrations/` (schema `admin` or `platform`),
   with its class line.
3. **The page:** `apps/web/src/app/<area>/page.tsx` (see [apps/web/README.md](../web/README.md)).
4. **The menu:** an entry in `apps/web/src/lib/menu.ts`.
5. **The texts:** in the part of `apps/web/src/lib/i18n/en/` that holds its neighbours.
6. **The handbook:** its page in `docs/handbooks/platform/en/` in the same pull request.
7. **Tests:** `test/<area>.test.ts` against the test database (`.claude/local-test.sh`), including the
   403 for a role without the area.
