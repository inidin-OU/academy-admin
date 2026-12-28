# Contributing to the admin console

Thank you for helping. The console is in a public **beta**, together with the portal. Bug
reports, fixes and documentation are the most welcome contributions right now. For a larger change,
open an issue first so we can agree on the approach before you build it.

## Licence of contributions

The console is licensed under the [GNU AGPLv3](LICENSE) (`AGPL-3.0-only`). Contributions are
accepted under the same licence: what you contribute is licensed to everyone under AGPL-3.0-only,
as the rest of the code is. There is no contributor licence agreement and no separate commercial
licence.

Sign off every commit to confirm you may contribute it under that licence
([Developer Certificate of Origin](https://developercertificate.org/)):

```bash
git commit -s -m "What the change does"
```

Only contribute code you wrote yourself, or code whose licence allows it to be included here.
Every production dependency must have a licence that can be combined with AGPLv3:
`node scripts/licence-check.mjs` checks them, and CI runs it.

## Setting up and checking

[Local development](docs/development.md) explains the setup (Node.js as `.nvmrc` says, PostgreSQL 18 with
pgvector), the checks and the agreed versions (`versions.json`, `bash scripts/pre-push-check.sh` before a push). A pull request must pass `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test` and
`pnpm build`.

## The rules that keep the console apart

The console is a security boundary around the most powerful accounts of an installation. Changes
must keep it one:

- **No code from the portal, and no calls to its API.** If the console needs something the portal
  does, it inserts a platform job, and the portal carries it out (the portal's
  [docs/platform-jobs.md](https://github.com/inidin-OU/academy-portal/blob/main/docs/platform-jobs.md)).
  A duplicated helper is fine. A shared package is not.
- **Only the portal tables the console is allowed to use.** The portal's
  [docs/database-consumers.md](https://github.com/inidin-OU/academy-portal/blob/main/docs/database-consumers.md)
  lists them. A new one needs a change on both sides.
- **The console's own data stays in the schema `admin`**, changed only by new migrations in
  `apps/api/migrations/`. Never edit a migration that has been merged. Each new migration says in
  its first lines whether the running code survives it (`-- deploy: expand`) or not
  (`-- deploy: contract`); `node scripts/release/migration-classes.mjs --check` checks it.
- **What comes from the shared database is untrusted input.** Validate it and escape it as you would
  a request body.
- **Every page checks the team member's roles** in the API, not only in the menu. A test shows that
  a role without the area gets a refusal.
- **Every text goes through the catalogue in `apps/web/src/lib/i18n/en/`** (one part per few neighbouring
  pages, put together in `en/index.ts`; every part stays under 500 lines).
- **A changed page updates its part of the platform handbook**
  ([docs/handbooks/platform/](docs/handbooks/platform/README.md)) in the same pull request.

## How the code is written

Read the neighbouring code first, and write it the same way: its naming, comment density and idiom.
Where code goes and how to add an area or a page: [apps/api/README.md](apps/api/README.md) and
[apps/web/README.md](apps/web/README.md). Prettier formats the code and Oxlint checks it (below). Commit messages say in a full sentence what
the change does for the people using it.

### Format and lint

- **Prettier** formats TypeScript, JavaScript, JSON, CSS and YAML at 120 characters a line
  (`.prettierrc.json`). Markdown and generated files are left out (`.prettierignore`). Let the editor
  format on save; the recommended VS Code extensions are in `.vscode/extensions.json`.
- **Oxlint** (`.oxlintrc.json`) fails on code that is wrong (category `correctness`, an unused disable
  comment too). Some rules are warnings whose number may not grow (`options.maxWarnings`): lower it
  when you remove one, never raise it.
- **Size limits** (`.oxlintrc.size.json`, portal ADR 0461), checked by `pnpm lint` through
  `scripts/size-check.mjs`. They count lines without blank lines and comments; a test file and the helpers in `test/` are held to the file limit only (portal ADR 0569):
  - a file at most 500 lines;
  - a function at most 100 lines (a React component in a `.tsx` file at most 250);
  - complexity at most 20, nesting at most 4 deep, at most 5 parameters.
  The places that were past them already are in `size-baseline.json`. They may only shrink: when one
  got smaller, main's nightly run lowers its number (`pnpm size:update`, with the other baselines, as one
  pull request from `ci/baselines`; the portal's ADR 0539), not a branch. A new place past a limit, or a listed one that
  grew, fails. Then split the file or the function. Only a person may decide to let one through, by
  editing the baseline in the PR and saying why.
- **Shell, Python, SQL and CSS** (portal ADR 0570), checked by `pnpm lint` through `scripts/lines-check.mjs`:
  a `.sh`, `.bash`, `.py`, `.sql` or `.css` file has at most 500 lines without blank lines and comments. There
  is no baseline: a file past it fails, and is split by topic into parts it loads. Migrations, test fixtures,
  `db/core-schema.sql`, `reports/` and installed or built files are left out.
- **Comments and structure** (portal ADR 0567), checked by `pnpm lint` through `scripts/comment-check.mjs`
  (an Oxlint plugin in `scripts/quality/`, `.oxlintrc.comment.json`) and `scripts/cycle-check.mjs`
  (`.oxlintrc.cycle.json`), on the same code as the size limits. The scripts and their tests are the
  portal's, kept as exact copies (`copies.json`):
  - every file starts with a comment that says what it holds;
  - every export has a `/** … */` right above it, of at least three words, that says more than its name.
    Not needed for re-exports, `export default <expression>`, a `…Props` type in a `.tsx` file, and the
    exports Next.js reads by name in its route files (`default`, `metadata`, `GET` …);
  - no code left in comments (delete it, Git keeps it), no comment that only repeats the next line, and
    comments in English;
  - no import circles (type-only imports don't count): move what both files need into a third module;
  - a file over 500 lines including comments and blank lines gets a warning, not an error.
  The gaps from when the checks came are in `comment-baseline.json` and `cycle-baseline.json`. They may
  only shrink, like the size baseline (the nightly run lowers them). New code complies at once, and so does
  code you change: a listed gap in lines your branch changed fails too, so a function you change gets its
  doc comment and a file you change gets its header.
- **No swallowed errors** (ADR 0049), checked by `pnpm lint` through
  `scripts/swallow-check.mjs` and oxlint's `eslint/no-empty` (an error in `apps/*/src`): a `.catch` whose handler drops
  its error and gives back a literal (`() => {}`, `() => null`, `() => []` …) and an empty `catch {}` fail. In the API
  use the handlers of `apps/api/src/ignored.ts` with a stable key and the reason (`warnIgnored`, `debugIgnored`,
  `unreadBody`, `missingTableIgnored` for a portal table the console may run without), or handle the failure: pass it
  on, or say it at `error` with `failedWith` / `reportFailure`. A place that is right as it is says why:
  `// swallow-ok: <why>` (browser code reading an error answer's body, for example).
- **Robust tests** (ADR 0018, the portal's ADR 0518): a test checks behaviour, not the wording of Node or a
  library; it uses no real clock (a fixed time, or the expectation from the same clock as the code). `pnpm
  lint` runs `scripts/clock-check.mjs`: a test that takes the year, month, day or hour of the real clock
  fails unless its file fixes the time or the line says why (`// fixed clock: <why>`, `-- fixed clock:` in
  SQL). `clock-baseline.json` is empty and may only stay so (`pnpm clock:update`).
  `pnpm lint` also runs `scripts/wording-check.mjs` (ADR 0019, the portal's ADR 0532): a line that
  checks a message with the words of Postgres, Node, OpenSSL or the fetch client ("permission denied",
  "violates", "socket hang up", "ECONNRESET" …) fails; check the code instead (SQLSTATE and
  `constraint_name`, `err.code`, the provider's code). Words that are right on purpose say why:
  `// own words: <why>`. `wording-baseline.json` is empty and may only stay so (`pnpm wording:update`).
  And `scripts/workflow-keys.mjs` (the portal's ADR 0531): a key written twice in one mapping of a
  workflow file fails (YAML parsers differ there; one drops a block without a word).
  `pnpm lint` also runs `scripts/eol-check.mjs` (the portal's ADR 0537): every text file is stored with LF
  (`.gitattributes`: `* text=auto eol=lf`); a file stored with CRLF fails, fix it with `git add --renormalize <file>`.
  `pnpm lint` also runs `scripts/zone-check.mjs` (ADR 0021, the portal's ADR 0535): a calendar boundary in
  `apps/api/src` names its zone (`apps/api/src/time/`), and the pages in `apps/web/src` show times through
  `lib/dates.ts` in the viewer's zone (addendum Z7), instead of `current_date`, a two-argument `date_trunc`,
  `toISOString().slice(0, 7|10)`, local Date getters, `getTimezoneOffset`, or `toLocale*String` and
  `Intl.DateTimeFormat` without a `timeZone`; a place right on purpose says
  `// zone: operation|customer|company|utc|viewer – <why>`. `zone-baseline.json` may only shrink: a change that
  fixes a place leaves it alone, the nightly baseline pull request lowers it.
  And `scripts/copy-check.mjs` (the portal's ADR 0568, itself an exact copy): files the console keeps as exact
  copies of the portal's (`copies.json`, among them the team's sign-in, `apps/api/src/passwords.ts` and `totp.ts`,
  the time modules, the quality and lint scripts and deploy helpers) are byte for byte the portal file they were
  taken from. A copy changed here alone fails. Change the portal's file first (its lint then names the console as a
  repository to take it over); after its merge run `node scripts/copy-check.mjs --from <portal checkout>` here,
  which also adds the copies the portal newly lists for the console.
- An exception names its reason: `// oxlint-disable-next-line <rule> -- <why>`.
- The commit that formatted the whole repository is in `.git-blame-ignore-revs`; run
  `git config blame.ignoreRevsFile .git-blame-ignore-revs` once so `git blame` skips it.
- ESLint is not used: typescript-eslint does not support TypeScript 7.

## Reporting security issues

Please don't open a public issue for a vulnerability. See [SECURITY.md](SECURITY.md).
