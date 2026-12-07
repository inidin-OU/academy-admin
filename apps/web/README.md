# The console's web app (`apps/web`)

Next.js with the App Router. It talks only to the console's API (`/api`). This page tells you where
code lives and how to add to it.

## Where things are

```
src/app/<area>/            one folder per page or area (finance, kits, people, server, ...)
src/components/shell.tsx   the frame and the shared parts: Shell, Title, Alert, useData, useCan, useMe,
                           and the classes button, quiet, danger, field, card, heading
src/components/parts.tsx   ListToolbar, SaveBar, SideNav
src/components/tabs.tsx    tabs kept in the address's hash; fold.tsx: sections that open on click
src/components/<area>.tsx  an area's parts used by more than one page (finance, kits, tickets, ...)
src/lib/api.ts             the client of the console's API
src/lib/<area>.ts          an area's pure logic, each with its .test.ts
src/lib/menu.ts            the menu and the page search
src/lib/i18n/en/           every text, in parts (index.ts puts them together)
```

## Rules for new code

1. **A page builds from the shared parts.**
   - Use `Shell` and `Title` for the frame, `useData` to load, `useCan(area)` to show what someone
     may change, and `Alert` for errors.
   - Use `ListToolbar`, `SaveBar` and `Tabs`/`Fold` instead of their own versions.
   - Style with the classes from `shell.tsx`. A class string that repeats on several pages becomes
     a part.
2. **Logic goes into `lib/<area>.ts`** as plain functions with a unit test, not into the page. The
   page shows and calls.
3. **Big pages split:** a page stays under 250 lines per component (`pnpm lint` checks it). A long
   form becomes its own component, and a form with many fields keeps its state in one object or a
   `useReducer`, not in twenty `useState`s.
4. **Every text through the catalogue in `lib/i18n/en/`.**
5. **The page's types** come from the API's answer and are written once in `lib/<area>.ts`, not again
   in each page.
6. **The menu shows only what a role may open**, and the API checks it again (`guard`).

## Adding a page

1. `src/app/<area>/page.tsx` with `Shell`, `Title` and `useData`.
2. Its entry in `lib/menu.ts`, with `about` and its tabs, so the search finds it.
3. Its texts in the part of `lib/i18n/en/` that holds its neighbours.
4. Its handbook page in `docs/handbooks/platform/en/`.
5. Tests for its logic in `lib/<area>.test.ts`.
