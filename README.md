# Finance

A private app for one person that shows how investments have grown over time, across ISAs, pensions and other accounts. It shares the look of [Balance](https://github.com/Altirix/balance).

You can sign in, add accounts by hand, and record what each one is worth on a day. It shows the growth of each account and of all of them together, apart from what you paid in, and the gain on each fund, share and coin, realised and unrealised, by tax year. Reading accounts from providers and files comes next.

## Run it on your computer

You need [Node 22 or newer](https://nodejs.org) and pnpm. No database is needed: the local copy keeps its own, with made-up accounts.

```sh
npm install -g pnpm
pnpm install
pnpm dev
```

Open http://localhost:5173 and sign in with `sample-password`. Delete the folder `apps/api/.data` to start again.

## Run it on a server

The API needs Postgres and these settings, as environment variables:

| Name                 | Needed | What it is                                                                                |
| -------------------- | ------ | ----------------------------------------------------------------------------------------- |
| `DATABASE_URL`       | yes    | `postgres://user:password@host/database`                                                  |
| `PUBLIC_ORIGIN`      | yes    | Where the browser opens the app, such as `https://finance.example.org`. It must be https. |
| `API_HOST`           | no     | The address to listen on. `127.0.0.1` by default.                                         |
| `API_PORT`           | no     | `8788` by default.                                                                        |
| `TRUSTED_PROXY_HOPS` | no     | How many reverse proxies are in front of the API. `1` by default; `0` when there is none. |
| `LOG_LEVEL`          | no     | `debug`, `info`, `warn`, `error` or `silent`. `info` by default.                          |

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @finance/api set-password
pnpm --filter @finance/api start
```

- `set-password` asks for the one password of the app. There is no sign-up page. Run it again to change the password; that signs out every browser.
- `start` applies new database migrations, then serves the API under `/v1`.
- A web server has to serve `apps/web/dist` at the same address, send `/v1` to the API, and answer every other path with `index.html`.

## Check a change

```sh
pnpm check
pnpm build
```

`pnpm check` runs the format, lint and type checks and the tests. The API tests use an in-memory Postgres; set `FINANCE_TEST_POSTGRES_URL` to run them on a real server, where each test file makes and drops its own database.

After a change to how a screen looks, compare the screens with their design boards:

```sh
pnpm --filter @finance/design exec playwright install chromium
pnpm design:compare
```

The first command is needed once.

## Where things are

- `packages/core`: money, dates, account types, and the shape of every API request and answer.
- `apps/api`: the API, the database and the providers.
- `apps/web`: the screens.
- [docs/design](docs/design/README.md): the design board of every screen beside the built screen, and [how to change one](docs/design/design-map.md).
- [docs/data-model.md](docs/data-model.md): what is stored, and the rules for money and dates.
- [docs/gains.md](docs/gains.md): how gains and returns are worked out, with an example.
- [docs/adding-a-provider.md](docs/adding-a-provider.md): how a new provider or file format plugs in.

## License

Source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE), as Balance is.
