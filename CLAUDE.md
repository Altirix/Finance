# Finance

One person's investments over time. docs/developer-guide.md says how to run it; docs/ also holds the data rules and how providers plug in. README.md is the front page: a new feature gets a line there, and its details go in docs/.

- This repository is public. Use made-up names, amounts and keys only, in code, tests, screenshots and pull requests.
- Money is integer minor units; quantities, prices and rates are decimal text. Read docs/data-model.md before touching either.
- The layers: `packages/core` has no I/O; `apps/web` and `apps/api` meet only in core, whose `api/` holds every request and answer as a zod schema.
- Everything under `/v1` after the session middleware in `apps/api/src/app.ts` needs a sign-in. Keep new routes below it.
- The look is Balance's (github.com/Altirix/balance, `apps/web`). Use the tokens in `styles/tokens.css`.
- Build from shared parts; do not write a custom one for each screen. Look in this order: docs/design/components.md, then Balance (copy the part, leave out what Finance does not use), then an established library. Write a new part only when none of them fits. Markup or a helper that a second screen needs moves to `components` in the same change, with a line in components.md.
- Screens are designed for a phone first, in both themes. Check a new one at 390px and 1280px, light and dark.
- From 960px a screen has a side column. Put its facts and actions in `components/Beside.tsx`, and leave the chart and lists in the main column. A phone shows the same parts in one column.
- Every screen has a design board in `docs/design`. Change the board first, then the app, and run `pnpm design:compare`: see docs/design/design-map.md. Never redraw a board to hide a difference.
- On a wide window, forms and the pages under More open as a panel beside their page. List a new one in `apps/web/src/app/panels.ts`.
- `pnpm check` before a pull request, and `pnpm e2e` when a screen changes. New code needs tests: CI fails under 80% of the changed lines (docs/developer-guide.md, "Check a change"). A schema change needs a migration, and only one branch can own the next number: see the end of docs/data-model.md.
