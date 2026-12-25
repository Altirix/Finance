# Developer guide

How to run Finance on your computer, where things are, and what a change has to pass.

## Run it

You need [Node 22 or newer](https://nodejs.org) and pnpm. No database is needed: the local copy keeps its own, with made-up accounts.

```sh
npm install -g pnpm
pnpm install
pnpm dev
```

Open http://localhost:5173 and a made-up sign-in lets you in. Delete the folder `apps/api/.data` to start again.

## Where things are

- `packages/core`: money, dates, account types, and the shape of every API request and answer. It has no I/O.
- `apps/api`: the API, the database and the providers.
- `apps/web`: the screens.
- `tests/e2e`: the browser tests.
- `tools`: the checks that CI runs, and the design comparison.
- [design](design/README.md): the design board of every screen beside the built screen, [how to change one](design/design-map.md), and the [shared parts](design/components.md).
- [data-model.md](data-model.md): what is stored, the rules for money and dates, and how to change the schema.
- [adding-a-provider.md](adding-a-provider.md): how a new provider or file format plugs in.

## Check a change

```sh
pnpm check
pnpm build
```

`pnpm check` runs the format, lint and type checks, looks for unused and copied code, and runs the tests. The API tests use an in-memory Postgres; set `FINANCE_TEST_POSTGRES_URL` to run them on a real server, where each test file makes and drops its own database.

CI runs that and more on every pull request, on every push to `main`, and every night on `main`. A newer push to a pull request stops its older run. On `main` a started run finishes, and only the newest push waits behind it. `CI result` is red when any of it fails.

| Check          | What it is                                                                                                                                                                                           | On your computer              |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Coverage       | A floor for each part of the app (`vitest.config.ts`), and 80% of the lines a pull request changes                                                                                                   | `pnpm test:coverage`          |
| Browser tests  | The built app with the real API, on a phone and a desktop window, light and dark. Every screen that a link leads to must be accessible (WCAG 2.2 AA) and fit the window                              | `pnpm e2e`                    |
| Design boards  | Every screen differs from its board in [docs/design](design/README.md) by 0.5% at most                                                                                                               | `pnpm design:compare --check` |
| Mutation tests | Small faults put into `packages/core`; the tests must catch 80% of them                                                                                                                              | `pnpm mutation`               |
| Lighthouse     | Overview, Accounts, Holdings and Tax, signed in, on a slow phone. The median of three runs must score 75 for performance, 95 for accessibility and 90 for best practices (`tests/e2e/lighthouse.ts`) | `pnpm lighthouse`             |
| Postgres       | The API tests and the server commands on a real Postgres                                                                                                                                             | `FINANCE_TEST_POSTGRES_URL`   |
| Migrations     | The schema has its migration, no migration on `main` was edited, and a filled database of the first release upgrades                                                                                 | `pnpm test`                   |
| Download size  | The scripts and styles, compressed, under a limit (`tools/ci/bundle-size.ts`)                                                                                                                        | after `pnpm build`            |
| Audit          | Secrets in the commits, known vulnerabilities, licences, and the safety of the workflows                                                                                                             |                               |

The browser tests and Lighthouse need Chromium once: `pnpm --filter @finance/e2e exec playwright install chromium`.

The score badges of the README come from the last run on `main` that passed: after a merge, at night, or started by hand (Actions, CI, Run workflow). Coverage is of all lines. The Lighthouse badges show the lowest score of the four screens. The `badges` job of `ci.yml` writes them to the `badges` branch, which holds nothing else; do not merge it.

After a change to how a screen looks, compare the screens with their design boards:

```sh
pnpm --filter @finance/design exec playwright install chromium
pnpm design:compare
```

The first command is needed once.

## Make a release

1. Write `docs/releases/<version>.md` for the people who use Finance or run a server: what they can do now, what an upgrade needs, and what does not work yet. Link to files at the tag, not with relative paths, because GitHub shows the notes on the release page. Merge it.
2. Wait until `CI result` is green for that commit of `main`.
3. Publish the release, which makes the tag on that commit:

   ```sh
   gh api repos/Altirix/Finance/releases -f tag_name=v0.1.0 -f target_commitish=<full commit> \
     -f name='Finance v0.1.0' -F body=@docs/releases/0.1.0.md -F generate_release_notes=true
   ```

4. Move [nix-packages](https://github.com/Altirix/nix-packages/tree/main/finance) to the tag: `finance/default.nix` says how.

A tag never moves. A fix after a release is the next patch version.
