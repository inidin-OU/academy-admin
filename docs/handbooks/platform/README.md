# The platform handbook

The handbook of the platform's team (portal ADR 0274): how to use the admin console, one page per
area of the console. The console shows it under **Help**, and its API hands each team member only the
pages of the areas their roles open (`GET /api/handbook`). The portal's docs site publishes the same
pages whole as the handbook "Administer the server" (its `apps/docs/scripts/sync-console-docs.mjs` takes a
snapshot; links to the console's pages become plain text there). The files are part of the repository's
public copy, as the console's code is, so they never hold secrets, addresses of our own servers or
anything else that isn't for everyone who runs a console.

    docs/handbooks/platform/en/<page>.md

English only, as the console is.

Long pages keep their chapters beside the main Markdown file. A line such as
`[AI providers](ai.ai-providers.section.md)` opens that chapter in the repository.
The console and the documentation site join the chapters in link order so the public
page, its section links and the reader's role requirements stay together.

## A page

```md
---
title: "Watching the platform"
area: watch
order: 2
---

One or two sentences: what this area is for and who works in it.

## Attention

**Where:** Watch → Attention

What the page shows, what each part means, and what to do about it: the steps, the buttons, what
happens after a click, who else sees it.

:::tip
A short hint that saves time.
:::
```

- `area` decides who gets the page, as the menu does: `overview` (everyone), `watch` (admin,
  operations, support, auditor), `operations`, `support`, `courses`, `kits` (the course factory's
  readers: admin, content, auditor, reviewer), `ai`, `finance`, `team`. A page's sections may
  mention what only writers (not auditors) can do.
- `order` is the page's place in the handbook.
- Headings `##` are the console's pages, in the menu's order; `###` their parts. A section's id is
  its heading in lower case with dashes (`## Payout runs` → `#payout-runs`).
- What the renderer knows (`apps/web/src/components/handbook.tsx`): headings, paragraphs, `-` and
  `1.` lists, `**bold**`, `` `code` ``, `[links](/console-path)` (to the console's own pages only),
  tables with `|`, `:::tip` / `:::note` / `:::caution` blocks, and pictures on a line of their own,
  `` (lower case, digits and dashes; `.jpg` or `.png`). No HTML.
- Pictures are taken, never drawn by hand: `apps/web/scripts/handbook-screenshots.mjs` from a console on
  your machine with made-up data (`apps/api/scripts/handbook-db.ts` builds its database from
  `apps/api/scripts/handbook-seed/*.sql`), as listed in `apps/web/scripts/handbook-shots/<area>.json`.
  A test fails for a picture no page shows, or a page showing one that isn't there.
- Every short label of the console (`lib/i18n/en/`: at most five words, not a sentence) must be named in some
  page (`apps/web/src/lib/handbook-coverage.test.ts`); the labels not explained when that check began are
  in `handbook-coverage-baseline.json`, which may only shrink (`UPDATE_HANDBOOK_COVERAGE=1`).
- Write for the task, from the console's own words (`apps/web/src/lib/i18n/en/`): name buttons
  and fields as the page shows them. Never describe what the console doesn't do.
