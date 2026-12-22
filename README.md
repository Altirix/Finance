# Finance

A private app for one person that shows how investments have grown over time, across ISAs, pensions and other accounts. It shares the look of [Balance](https://github.com/Altirix/balance).

You can sign in, add accounts by hand, record what each one is worth on a day, and what was paid in or transferred. It shows the growth of each account and of all of them together, apart from what you paid in, and the gain on each fund, share and coin, realised and unrealised, by tax year. It also shows what is left of the ISA and pension allowances of a tax year, and how much interest was earned against the tax-free savings allowance, and what you put in and took out in each tax year. Trading 212, Interactive Brokers, eToro, Alpaca, tastytrade, Kraken, Binance, Coinbase, Bitpanda and 13 more crypto exchanges are read for you every day with a view-only key, and so are Bitcoin and Ethereum wallets by their public address. Files from AJ Bell, InvestEngine and Freetrade fill in orders, payments and holdings, and a price service values those each day. Your home, car, mortgage, loans and credit cards can be added as accounts too: the total is then your net worth, with a chart of it over time. Everything can be exported as CSV files, under More.

You can give an account a goal, such as a house deposit by a day, and see if you are on track for it.

The Holdings page compares what your money is in with the split you want, and says what to add to next.

The Fees page says what platforms, pensions and funds cost you in a year.

The Forecast page says how likely it is that your money lasts after you stop work.

AJ Bell, Hargreaves Lansdown, Vanguard UK, Robinhood and [many other brokers](https://snaptrade.com/brokerage-integrations) can be read every day too, through [SnapTrade](https://snaptrade.com).

The connections to Interactive Brokers, eToro, Alpaca, tastytrade, the crypto exchanges other than Kraken and Binance, and the wallets follow the providers' documents and are tested with made-up answers only: nobody has tried them on a real account yet.

## Run it on your computer

You need [Node 22 or newer](https://nodejs.org) and pnpm. No database is needed: the local copy keeps its own, with made-up accounts.

```sh
npm install -g pnpm
pnpm install
pnpm dev
```

Open http://localhost:5173 and press the button: a made-up sign-in lets you in. Delete the folder `apps/api/.data` to start again.

## Run it on a server

The API needs Postgres, an SSO provider ([below](#sign-in)) and these settings, as environment variables:

| Name                 | Needed | What it is                                                                                |
| -------------------- | ------ | ----------------------------------------------------------------------------------------- |
| `DATABASE_URL`       | yes    | `postgres://user:password@host/database`                                                  |
| `PUBLIC_ORIGIN`      | yes    | Where the browser opens the app, such as `https://finance.example.org`. It must be https. |
| `CREDENTIALS_KEY`    | no     | Encrypts the keys of your connections. Without it, no provider can be connected.          |
| `API_HOST`           | no     | The address to listen on. `127.0.0.1` by default.                                         |
| `API_PORT`           | no     | `8788` by default.                                                                        |
| `TRUSTED_PROXY_HOPS` | no     | How many reverse proxies are in front of the API. `1` by default; `0` when there is none. |
| `EODHD_API_KEY`      | no     | Your key for daily prices. See [Prices](#prices-for-accounts-kept-from-files).            |
| `LOG_LEVEL`          | no     | `debug`, `info`, `warn`, `error` or `silent`. `info` by default.                          |

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @finance/api start
```

- `start` applies new database migrations, then serves the API under `/v1`.
- A web server has to serve `apps/web/dist` at the same address, send `/v1` to the API, and answer every other path with `index.html`. [docs/hosting.md](docs/hosting.md) has the rules for Caddy, and how to back up, restore and update.

### Sign-in

Finance has no password of its own. You sign in with your single sign-on (SSO) provider, such as [Kanidm](https://kanidm.com), and with the passkey you keep there. Any OpenID Connect provider works that has PKCE and puts a `groups` claim in the ID token. Give it this redirect address:

```
https://finance.example.org/v1/session/callback
```

| Name                 | Needed | What it is                                                                                                                           |
| -------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `SSO_ISSUER`         | yes    | The provider's issuer address. For Kanidm: `https://sso.example.org/oauth2/openid/<client>`                                          |
| `SSO_CLIENT_ID`      | yes    | The client you made for Finance there.                                                                                               |
| `SSO_CLIENT_SECRET`  | yes    | Its secret, sent in the body of the token request.                                                                                   |
| `SSO_ALLOWED_GROUPS` | yes    | Who may sign in: groups at the provider, with commas between them, written as it sends them. For Kanidm: `finance_users@example.org` |
| `SSO_NAME`           | no     | The name on the button. `SSO` by default.                                                                                            |
| `SSO_SESSION_DAYS`   | no     | Days until a browser has to sign in again. `30` by default.                                                                          |

Everyone in those groups sees the same accounts, so allow only yourself. For Kanidm, give the client the scopes `openid` and `groups` for that group.

While the provider is down nobody can sign in, but a browser that is signed in stays so. Taking someone out of the group keeps them from signing in again. To sign out every browser at once, empty the `sessions` table.

### Connect a provider

Finance encrypts the keys you type in before it stores them. The key that does this stays in the server's settings, so a copy of the database alone opens nothing. Make one, and set it as `CREDENTIALS_KEY`:

```sh
openssl rand -base64 32
```

Keep it somewhere safe, apart from the database backups. If you lose or change it, enter the provider keys again.

Then open More, Connections. The page says how to make a view-only key at each provider. Connected accounts are read every day, and when you press the refresh button beside the total. Finance refuses a Kraken, Binance, Coinbase, Bitpanda or Starling key that can trade or move money. Trading 212, Alpaca, eToro, Monzo, Wise and most of the other crypto exchanges do not tell what a key can do, so allow only reading there.

- Accounts are read at 23:30 London time, so a day's value includes that day's payments. The API server has to be running then; if it was off, it reads when it starts. "Update now" reads at any time.
- The first read of a long history takes up to an hour, because the providers limit how fast it goes.
- The server must reach the providers you connect: `live.trading212.com`, `api.snaptrade.com`, `ndcdyn.interactivebrokers.com`, `public-api.etoro.com`, `api.alpaca.markets`, `api.tastyworks.com`, `api.kraken.com`, `api.binance.com`, `api.starlingbank.com`, `api.monzo.com`, `api.enablebanking.com`, `lunchflow.app` and `api.wise.com`. Those with accounts in dollars also need Kraken's public prices, to turn dollars into pounds.
- **Other crypto exchanges:** Revolut X, Bitstamp, OKX, Bybit, Crypto.com Exchange, Blockchain.com Exchange, Bitvavo, Bitfinex, Gate, Bitget, MEXC, CoinMate and Poloniex are read through [ccxt](https://docs.ccxt.com), at the exchange's own API address. Coins in earn products, loans and futures are not counted.
- **Coinbase and Bitpanda** are read at `api.coinbase.com` and `api.public.bitpanda.com`. A Bitpanda key lasts a year at most, so replace it before then.
- **Wallets:** bitcoin addresses are looked up at `blockstream.info`, and an Ethereum address at `api.blockscout.com` with a free key. Both companies see which addresses you ask for. An Ethereum wallet counts ether and nine well-known tokens on Ethereum itself, no other network.
- Monzo and Enable Banking (Barclays, HSBC, NatWest, RBS, Coutts) have no key to paste. You register an app there, and sign in at the bank. The bank asks you to sign in again after some months.
- eToro does not list deposits. Add what you paid in and took out by hand, or it counts as growth.
- AJ Bell, Robinhood and many other brokers have no key of their own. You sign in to them at SnapTrade, a company that then sees your holdings and transactions, and give Finance a SnapTrade key. When a broker asks you to sign in again, do it at [dashboard.snaptrade.com](https://dashboard.snaptrade.com).

## Import files

Open an account at AJ Bell, InvestEngine or Freetrade and choose Import files. You see what the files hold before anything is stored. Files may overlap, and importing one again adds nothing twice.

- **AJ Bell:** from the history page, the transaction history and the cash statement, both as CSV and for the same dates.
- **InvestEngine:** Reports, Trading statement, one portfolio, CSV. It has no payments in, fees or cash, so the account's value is its investments only.
- **Freetrade:** the activity feed with all activity, as CSV, one for each account. It has no cash balance either.

If SnapTrade reads your AJ Bell account, you need no files. If it stops working, add a new AJ Bell account, import the files there and delete the old one: files are refused on an account that a connection has filled.

Start with the oldest orders: what an account holds is worked out from all its orders.

## Prices for accounts kept from files

Files say what you hold, not what it is worth today. Prices come from [EODHD](https://eodhd.com/pricing). Its free plan allows 20 requests a day with a year of history, and the app needs about one a day for each holding. Make a free account there, set `EODHD_API_KEY`, and restart the API.

InvestEngine and Freetrade holdings are found by their ISIN. AJ Bell files give a name only, so choose the price of each holding once, under Prices on the account. The free plan does not list fund data, so a fund may stay without a price; the account then gets no daily value, and you can still type one in.

## Prices of an index

The Benchmark page compares your investments with the same payments in an index fund. Its prices need the same `EODHD_API_KEY`, and one request a day. The first read gives one year; the app keeps every price, so the comparison grows longer from there.

## What is inside your funds

The Overlap page under Holdings shows the companies, countries and sectors inside your funds. The lists come once a week from the public sites of iShares and Vanguard UK, with no key, so the server must reach `www.blackrock.com` and `www.vanguard.co.uk`. iShares may refuse a server at a hosting company; its funds then stay without a list. For a pension or another manager's fund, choose the fund most like it on the page.

## Check a change

```sh
pnpm check
pnpm build
```

`pnpm check` runs the format, lint and type checks, looks for unused and copied code, and runs the tests. The API tests use an in-memory Postgres; set `FINANCE_TEST_POSTGRES_URL` to run them on a real server, where each test file makes and drops its own database.

CI runs that and more on every pull request, and every night on `main`. `CI result` is red when any of it fails.

| Check          | What it is                                                                                                                                                              | On your computer              |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Coverage       | A floor for each part of the app (`vitest.config.ts`), and 80% of the lines a pull request changes                                                                      | `pnpm test:coverage`          |
| Browser tests  | The built app with the real API, on a phone and a desktop window, light and dark. Every screen that a link leads to must be accessible (WCAG 2.2 AA) and fit the window | `pnpm e2e`                    |
| Design boards  | Every screen differs from its board in [docs/design](docs/design/README.md) by 0.5% at most                                                                             | `pnpm design:compare --check` |
| Mutation tests | Small faults put into `packages/core`; the tests must catch 80% of them                                                                                                 | `pnpm mutation`               |
| Postgres       | The API tests and the server commands on a real Postgres                                                                                                                | `FINANCE_TEST_POSTGRES_URL`   |
| Migrations     | The schema has its migration, no migration on `main` was edited, and a filled database of the first release upgrades                                                    | `pnpm test`                   |
| Download size  | The scripts and styles, compressed, under a limit (`tools/ci/bundle-size.ts`)                                                                                           | after `pnpm build`            |
| Audit          | Secrets in the commits, known vulnerabilities, licences, and the safety of the workflows                                                                                |                               |

The browser tests need Chromium once: `pnpm --filter @finance/e2e exec playwright install chromium`.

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
- [docs/overlap.md](docs/overlap.md): what is inside the funds and where the lists come from, with an example.
- [docs/benchmark.md](docs/benchmark.md): how the comparison with an index works, with an example.
- [docs/allowances.md](docs/allowances.md): how ISA, pension and savings interest allowances are worked out, and adding a tax year.
- [docs/money-in-and-out.md](docs/money-in-and-out.md): what counts as paid in, taken out and transferred.
- [docs/forecast.md](docs/forecast.md): how the retirement forecast works, and what it leaves out.
- [docs/target-mix.md](docs/target-mix.md): what your money is in, the split you want, and what to add to next, with an example.
- [docs/fees.md](docs/fees.md): how the yearly cost is worked out, and where the published platform fees come from.
- [docs/goals.md](docs/goals.md): how the app tells if a goal is on track, with an example.
- [docs/regular-savers.md](docs/regular-savers.md): how the plan for regular savers is worked out, with an example.
- [docs/spending.md](docs/spending.md): how payments get a category, and how bills and the balance after them are worked out.
- [docs/reminders.md](docs/reminders.md): what Overview reminds you of, and when.
- [docs/hosting.md](docs/hosting.md): the web server, backups and restoring one.
- [docs/adding-a-provider.md](docs/adding-a-provider.md): how a new provider or file format plugs in.

## License

Source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE), as Balance is.
