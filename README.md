# Finance

A private app for one person that shows how investments have grown over time, across ISAs, pensions and other accounts. It shares the look of [Balance](https://github.com/Altirix/balance).

You can sign in, add accounts by hand, and record what each one is worth on a day. Files from AJ Bell and InvestEngine fill in orders, payments and holdings, and a price service values those each day. Reading accounts from providers, and working out gains, come next.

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
| `EODHD_API_KEY`      | no     | Your key for daily prices. See [Prices](#prices-for-accounts-kept-from-files).            |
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

## Import files

Open an account at AJ Bell or InvestEngine and choose Import files. You see what the files hold before anything is stored. Files may overlap, and importing one again adds nothing twice.

- **AJ Bell:** from the history page, the transaction history and the cash statement, both as CSV and for the same dates.
- **InvestEngine:** Reports, Trading statement, one portfolio, CSV. It has no payments in, fees or cash, so the account's value is its investments only.

Start with the oldest orders: what an account holds is worked out from all its orders.

## Prices for accounts kept from files

Files say what you hold, not what it is worth today. Prices come from [EODHD](https://eodhd.com/pricing). Its free plan allows 20 requests a day with a year of history, and the app needs about one a day for each holding. Make a free account there, set `EODHD_API_KEY`, and restart the API.

InvestEngine holdings are found by their ISIN. AJ Bell files give a name only, so choose the price of each holding once, under Prices on the account. The free plan does not list fund data, so a fund may stay without a price; the account then gets no daily value, and you can still type one in.

## Check a change

```sh
pnpm check
pnpm build
```

`pnpm check` runs the format, lint and type checks and the tests. The API tests use an in-memory Postgres; set `FINANCE_TEST_POSTGRES_URL` to run them on a real server, where each test file makes and drops its own database.

## Where things are

- `packages/core`: money, dates, account types, and the shape of every API request and answer.
- `apps/api`: the API, the database and the providers.
- `apps/web`: the screens.
- [docs/data-model.md](docs/data-model.md): what is stored, and the rules for money and dates.
- [docs/adding-a-provider.md](docs/adding-a-provider.md): how a new provider or file format plugs in.

## License

Source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE), as Balance is.
