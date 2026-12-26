# Finance

[![CI](https://github.com/Altirix/Finance/actions/workflows/ci.yml/badge.svg)](https://github.com/Altirix/Finance/actions/workflows/ci.yml)
[![CodeQL](https://github.com/Altirix/Finance/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/Altirix/Finance/actions/workflows/codeql.yml?query=branch%3Amain)
[![Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/Finance/badges/coverage.json)](docs/developer-guide.md#check-a-change)
[![Mutation score](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/Finance/badges/mutation.json)](docs/developer-guide.md#check-a-change)
[![Lighthouse performance](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/Finance/badges/lighthouse-performance.json)](docs/developer-guide.md#check-a-change)
[![Lighthouse accessibility](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/Finance/badges/lighthouse-accessibility.json)](docs/developer-guide.md#check-a-change)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue)](LICENSE)

A private web app for one person's investments over time, across ISAs, pensions, bank accounts and crypto in the UK. Source-available under PolyForm Noncommercial 1.0.0, self-hosted.

<p align="center">
  <img src="docs/design/pictures/overview.phone.light.app.webp" width="190" align="top" alt="Overview: net worth over time, goals and what is left to pay in">
  <img src="docs/design/pictures/holdings.phone.light.app.webp" width="190" align="top" alt="Holdings: funds, gains and the mix beside its target">
  <img src="docs/design/pictures/tax.phone.light.app.webp" width="190" align="top" alt="Tax: estimated tax and the allowances left">
  <img src="docs/design/pictures/forecast.phone.light.app.webp" width="190" align="top" alt="Forecast: how likely it is that the money lasts">
</p>

Connect your accounts, import their files, or type in what they are worth. Finance keeps what you paid in apart from what it grew by, for each account and for all of them together. It shares the look of [Balance](https://github.com/Altirix/balance). The names and amounts in the pictures are made up.

## Features

### Investments

- **Total over time.** Everything you have, less what you owe, in one chart on the first page.
- **The past filled in.** Connect an account, and its charts start with up to a year of past values, worked out from your orders, payments and daily prices.
- **Missing history.** Finance says when old orders or payments are not on record, and takes your provider's files to fill them in.
- **Growth.** The value of each account over time, the return, and the same payments in an index fund beside it.
- **Gains.** What you made on each fund, share and coin, sold or still held, by tax year.
- **Mix.** Shares, bonds, cash and crypto beside the split you want, and what to add to next.
- **Overlap.** The companies, countries and sectors inside your funds, and how much two funds share.
- **Fees.** What platforms, pensions and funds cost you in a year.

<p align="center">
  <img src="docs/design/pictures/account.phone.light.app.webp" width="190" align="top" alt="One account, with its growth, holdings and payments">
  <img src="docs/design/pictures/overlap.phone.light.app.webp" width="190" align="top" alt="Overlap: the companies inside the funds">
  <img src="docs/design/pictures/fees.phone.light.app.webp" width="190" align="top" alt="Fees: the yearly cost of platforms and funds">
</p>

<p align="center">
  <img src="docs/design/pictures/overview.desktop.light.app.webp" width="760" alt="Overview on a wide screen">
</p>

### Tax

- **Allowances.** What you can still pay into ISAs, a Lifetime ISA and pensions in a tax year.
- **Tax-free amounts.** Interest, dividends and capital gains against theirs, with an estimate of the tax on dividends and gains.
- **Tax return.** The figures in the words and order of the return.

<p align="center">
  <img src="docs/design/pictures/tax-pensions.phone.light.app.webp" width="190" align="top" alt="The pension allowance, with unused allowance from earlier years">
  <img src="docs/design/pictures/tax-return.phone.light.app.webp" width="190" align="top" alt="The figures for a tax return">
</p>

### Plans

- **Goals.** An amount for one account to reach by a day, such as a house deposit, and if you are on track for it.
- **Forecast.** How likely it is that your money lasts after you stop work, over 1,000 made-up futures.
- **Regular savers.** What to pay into which saver each month for the most interest after tax.

<p align="center">
  <img src="docs/design/pictures/account-goal.phone.light.app.webp" width="190" align="top" alt="A Lifetime ISA with a goal">
  <img src="docs/design/pictures/savers.phone.light.app.webp" width="190" align="top" alt="The plan for regular savers">
</p>

### Everyday money

- **Net worth.** Your home, car, mortgage, loans and credit cards beside your savings and investments.
- **Spending.** What your bank accounts and Trading 212 card paid, by category, with your own rules to sort payments.
- **Bills.** What is due in the next 31 days, and what is left after it.
- **Reminders.** A bank that needs a new sign-in, a bill you cannot cover, an ISA allowance that is about to end, or an account with missing history.

<p align="center">
  <img src="docs/design/pictures/spending.phone.light.app.webp" width="190" align="top" alt="A month of spending by category">
  <img src="docs/design/pictures/bills.phone.light.app.webp" width="190" align="top" alt="Bills, with the balance after each">
</p>

### Also

- Export everything as CSV files.
- Phone and desktop layouts, light and dark.
- [Hide the amounts](docs/hiding-amounts.md) with the eye beside a big one, or every time Finance opens.
- Add it to the [Home Screen](docs/home-screen.md) of your phone, and it opens full screen like an app.
- Sign in with your own single sign-on provider. Finance has no password of its own.

## Accounts it can read

Connected accounts are read every day, with a key or sign-in that you set to only read.

| Kind          | Read for you                                                                                                                                                                                                             |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Investments   | Trading 212, Interactive Brokers, eToro, Alpaca and tastytrade. AJ Bell, Hargreaves Lansdown, Vanguard UK, Robinhood and [more](https://snaptrade.com/brokerage-integrations) through [SnapTrade](https://snaptrade.com) |
| Banks         | Starling, Monzo and Wise. Barclays, HSBC, NatWest, RBS and Coutts through [Enable Banking](https://enablebanking.com), and others through [Lunch Flow](https://lunchflow.app)                                            |
| Crypto        | Kraken, Binance, Coinbase, Bitpanda and 13 more exchanges, and Bitcoin and Ethereum wallets by their public address                                                                                                      |
| Files         | AJ Bell, InvestEngine and Freetrade, as CSV. A price service values what they hold each day.                                                                                                                             |
| Anything else | Type in the value and the payments by hand.                                                                                                                                                                              |

For every connection but Trading 212, Kraken and Binance, the app warns that nobody has tried it on a real account yet: they follow the providers' documents and are tested with made-up answers. [Connections, files and prices](docs/connections.md) has the details of each one.

## Try it

You need [Node 22 or newer](https://nodejs.org) and pnpm. No database is needed: the local copy keeps its own, with made-up accounts.

```sh
npm install -g pnpm
pnpm install
pnpm dev
```

Open http://localhost:5173 and press the button.

## Run it on a server

Finance needs Postgres, a web server and an OpenID Connect provider, such as [Kanidm](https://kanidm.com). On NixOS, [Altirix/nix-packages](https://github.com/Altirix/nix-packages/tree/main/finance) sets up all but the provider. The [hosting guide](docs/hosting.md) has every setting. Two of them are optional, and the app says when it misses one:

- `CREDENTIALS_KEY` turns on connections. [Make one](docs/hosting.md#the-key-for-connections) with `openssl rand -base64 32`.
- `EODHD_API_KEY` turns on daily prices and the comparison with an index. [Get one](docs/connections.md#prices-for-accounts-kept-from-files) with a free account at EODHD.

## Docs

- [Hosting](docs/hosting.md): settings, sign-in, the web server, backups, upgrades and restoring a backup.
- [Releases](https://github.com/Altirix/Finance/releases): what each version changed.
- [On the Home Screen](docs/home-screen.md): add Finance to a phone like an app.
- [Hiding amounts](docs/hiding-amounts.md): what turns to dots, and for how long.
- [Connections, files and prices](docs/connections.md): connect a provider, import files, and where prices come from.
- [Developer guide](docs/developer-guide.md): layout, local setup and the checks a change has to pass.

How the figures are worked out, most with an example:

- Investments: [gains and returns](docs/gains.md), [comparison with an index](docs/benchmark.md), [target mix](docs/target-mix.md), [overlap](docs/overlap.md) and [fees](docs/fees.md).
- Tax: [allowances and tax](docs/allowances.md), and [money in and out](docs/money-in-and-out.md).
- Plans: [goals](docs/goals.md), [forecast](docs/forecast.md) and [regular savers](docs/regular-savers.md).
- Everyday money: [spending and bills](docs/spending.md), and [reminders](docs/reminders.md).

## License

Finance is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, change and share it for any noncommercial purpose; commercial use needs separate permission from the author.
