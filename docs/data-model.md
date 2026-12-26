# Data model

The tables are in [`apps/api/src/db/schema/index.ts`](../apps/api/src/db/schema/index.ts). The words they use (account types, kinds of money movement) are in [`packages/core`](../packages/core/src).

## Rules that hold everywhere

- **Money is an integer in minor units** (pence) of the account's own currency. An account's currency never changes.
- **Quantities, unit prices and exchange rates are exact decimals.** Postgres keeps them as `numeric(38, 18)` and the code reads them as text. Never turn one into a JavaScript number to do sums: use `decimal.ts` in core, whose `valueOf` multiplies a quantity by a price.
- **Prices are in pounds, not pence.** UK shares are often quoted in pence (GBX). Divide by 100 where the data comes in, and store GBP.
- **A date is a day in London** (`londonDay` in core). It decides the tax year.
- **Unknown is null, never zero or a guess.** A cost that a provider does not give stays null.

## Tables

| Table                | One row is                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sessions`           | A signed-in browser. Only a hash of its cookie is kept, and nothing about the person.                                                                        |
| `connections`        | A key or login that reads accounts. The key is encrypted (`security/seal.ts`).                                                                               |
| `accounts`           | An account at a provider, with its type (Stocks and shares ISA, Workplace pension, ...).                                                                     |
| `instruments`        | A fund, share or coin, shared by all accounts that hold it.                                                                                                  |
| `holdings`           | What an account holds now.                                                                                                                                   |
| `holding_values`     | What an account held on a day.                                                                                                                               |
| `daily_values`       | What a whole account was worth on a day, cash included.                                                                                                      |
| `orders`             | A buy or a sell.                                                                                                                                             |
| `share_moves`        | Units that came or went without money, in a split or a merger ([gains.md](gains.md)).                                                                        |
| `cash_flows`         | Money in or out that is not an order.                                                                                                                        |
| `prices`             | A closing price, for holdings whose provider gives no value.                                                                                                 |
| `price_listings`     | Where the price service finds an instrument, and the day it was last asked.                                                                                  |
| `cash_balances`      | The cash in an account at the end of a day, as a file says.                                                                                                  |
| `instrument_aliases` | Another key of an instrument, after two names turned out to be one fund.                                                                                     |
| `fx_rates`           | How much of a currency one pound bought on a day.                                                                                                            |
| `benchmark_prices`   | A closing price of a fund that stands for an index ([benchmark.md](benchmark.md)).                                                                           |
| `benchmark_choice`   | The index to compare with. No row until prices were read or one was picked.                                                                                  |
| `fund_lists`         | What a fund holds, as its manager publishes it ([overlap.md](overlap.md)).                                                                                   |
| `stand_ins`          | The fund whose list the person picked for a holding or account that has none.                                                                                |
| `tax_years`          | What only the person knows about a tax year: their pension limit, pension total, tax band and earlier capital losses.                                        |
| `saver_money`        | What there is to pay into regular savers, and the easy-access rate. A single row ([regular-savers.md](regular-savers.md)).                                   |
| `forecast_plan`      | When the person stops work and what they spend then. A single row ([forecast.md](forecast.md)).                                                              |
| `mix_target`         | The split between shares, bonds, cash and crypto that you want. A single row ([target-mix.md](target-mix.md)).                                               |
| `account_fees`       | What a platform or pension charges in a year, when you typed it in ([fees.md](fees.md)).                                                                     |
| `goals`              | What an account should be worth, and by when ([goals.md](goals.md)).                                                                                         |
| `fund_charges`       | The ongoing charge of a fund, in percent a year. No row: not known.                                                                                          |
| `regular_savers`     | A regular saver that is open or could be opened. It is not an account: its balance is in no total.                                                           |
| `bank_payments`      | What a bank account paid and got, with the category the bank gave it and the one you picked ([spending.md](spending.md)). It is in no growth or payment sum. |
| `category_rules`     | A text, and the category of every bank payment that has it.                                                                                                  |
| `bills`              | A bill or regular income: its amount, its account and when it is due.                                                                                        |

## What counts as growth

`cash_flows.kind` says why money moved, and `isExternalFlow` in core splits the kinds in two:

- **Paid in or taken out, so not growth:** `contribution`, `withdrawal`, `employer_contribution`, `tax_relief`, `government_bonus`, `transfer_in`, `transfer_out`.
- **Part of the return:** `dividend`, `interest`, `fee`, `tax`.

Three cases need care:

- The Lifetime ISA bonus is a `government_bonus`. It is kept apart from what you paid in, and it is not growth.
- A move between providers is a transfer, not a withdrawal and a new payment. It uses no ISA allowance. When both accounts are here, `counterpart_id` links the two sides.
- Amounts are signed: above zero is into the account, below zero is out of it.

## Homes and debts

A home, a car, a mortgage or a loan is an account too, with values typed in by hand and nothing else. `holdsMoney` in core is false for them, and that keeps them out of growth, payments, transfers, allowances and the forecast.

- **A debt's values are below zero** (`isDebt`), so a sum of accounts takes them off. The screens of the debt itself ask for and show what is owed, above zero.
- **Net worth** is every account in pounds together (`netWorthOf` in [`net-worth.ts`](../packages/core/src/net-worth.ts)). An account counts from its first value on, so a home added today raises the chart today. Add earlier values to fill in the past. The chart on Overview goes on to today with the last values.
- **Paid off or sold** is a value of 0. Deleting the account takes it out of the past too.
- Provider is stored as `other` and not shown.

[gains.md](gains.md) shows how the sums use this.
How payments use up the ISA and pension allowances is in [allowances.md](allowances.md).

How each tax year's payments are added up: [money-in-and-out.md](money-in-and-out.md).

## Which value wins

`daily_values.source` says where a value came from. A value typed in by hand is never replaced by a connection, a file or a price. Otherwise the newest read of a day replaces the older one.

`cash_flows.source` works the same way. A payment that a connection or file gave can be corrected on screen, such as a transfer that it called a payment. It keeps its `ref` and becomes `manual`, so the next read finds it and leaves it alone.

## Accounts kept from files

Files give orders, not holdings. For an account with no connection, `revalue` in [`apps/api/src/ledger`](../apps/api/src/ledger/revalue.ts) works out the rest from every order stored, and writes `holdings`, `holding_values` and `daily_values` (source `prices`). It may run at any time and always gives the same result.

- **Cost** is the average cost: a sale takes its share of the cost with it.
- **A day gets a value only when everything held has a price** from that day or the 7 days before. A part of an account is never shown as the whole.
- **Selling more than was bought** means that orders are missing. The account then gets no values until they are imported.
- **Cash** is the last balance a file gave, moved on by the orders and cash flows after it. When no file gives a balance, `cash_minor` is null and the value is the investments only.
- **A holding moved in** is a buy with a `transfer_in` of the same amount, so it needs no cash.
- **A payment typed in by hand** wins over the same one in a file: same kind, day and amount.
- **An account is kept from files or from a connection.** A connection never goes on in an account that only has files: start a new account and delete the old one. The other way round, files fill in what a connection did not give.

## Files beside a connection

A file and a connection give the same order another `ref`, and it would count twice. So `dropDoubles` in [`doubles.ts`](../apps/api/src/imports/doubles.ts) runs after each import and each read, and the connection's row always stays:

- **Orders, splits and mergers:** a row of a file goes when the connection has one of the same holding, side and quantity at most 5 days away, or 14 for a merger. Each row of the connection stands for one of the file.
- **Payments, dividends and fees:** a row of a file counts only before the first one the connection gave. From then on the connection's list has them all.
- **A holding that was moved in** keeps its `transfer_in`, whatever the day.
- **What is held, the cash and the values** come from the connection only. `isFromFiles` in `record.ts` tells the two kinds of account apart.
- **Names:** AJ Bell's files have no ISIN, so a holding has another name there. [`names.ts`](../apps/api/src/imports/names.ts) looks for the same ticker, then for the same order in both, then for the same words, and the person checks the match before the import. Joining two names cannot be undone.

## Before the first read of a connection

A provider says what an account holds now, not what it was worth last month. `fillPast` in [`past.ts`](../apps/api/src/ledger/past.ts) works out the days before the first read, and writes `holding_values` and `daily_values` (source `prices`). It runs after each read and with the daily prices, and always gives the same result.

- **It goes back from the first read.** What was bought later is taken off, and what was sold is added. Splits and mergers (`share_moves`) are undone too. The cash goes back the same way, through orders and cash flows.
- **It starts at the first order or cash flow,** and never before the first price. The free price service gives a year. Before that nothing is known, so nothing is drawn.
- **A day gets a value only when everything held has a price,** as with files. A value typed in by hand wins.
- **An estimate is named.** When the orders of a holding do not add up to what is held, some are missing. It then counts as held on days when it perhaps was not, and the screens say so.
- **It stops where it must be wrong:** where more was bought than there is, or where a price nearly halves or doubles overnight, which is a share split that is not on record.
- **Cash that falls below zero** means that a payment or an order is missing. The cash of all these days is then left out (`cash_minor` is null). The same goes for an account with no payment on record, because its cash would be what was paid in later.
- **Gaps between reads stay gaps.** Only the time before the first read is filled in.

[connections.md](connections.md#past-values-of-connected-accounts) says where the prices come from.

## Changing the schema

Edit the schema, then make a migration and commit both:

```sh
pnpm --filter @finance/api db:generate
```

Never edit a migration that is on `main`: the app refuses to start on a database whose migrations differ from its files.

Migrations are numbered in one row. When two branches each add `0001_...`, the second one to merge has to make its own again: merge `main`, take `main`'s copy of `apps/api/drizzle`, and run the command above once more.
