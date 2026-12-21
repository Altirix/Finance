# Data model

The tables are in [`apps/api/src/db/schema/index.ts`](../apps/api/src/db/schema/index.ts). The words they use (account types, kinds of money movement) are in [`packages/core`](../packages/core/src).

## Rules that hold everywhere

- **Money is an integer in minor units** (pence) of the account's own currency. An account's currency never changes.
- **Quantities, unit prices and exchange rates are exact decimals.** Postgres keeps them as `numeric(38, 18)` and the code reads them as text. Never turn one into a JavaScript number to do sums: use `decimal.ts` in core, whose `valueOf` multiplies a quantity by a price.
- **Prices are in pounds, not pence.** UK shares are often quoted in pence (GBX). Divide by 100 where the data comes in, and store GBP.
- **A date is a day in London** (`londonDay` in core). It decides the tax year.
- **Unknown is null, never zero or a guess.** A cost that a provider does not give stays null.

## Tables

| Table            | One row is                                                                               |
| ---------------- | ---------------------------------------------------------------------------------------- |
| `owner`          | The one person who signs in. There is only ever one row.                                 |
| `sessions`       | A signed-in browser. Only a hash of its cookie is kept.                                  |
| `connections`    | A key or login that reads accounts. The key must be encrypted before it is stored.       |
| `accounts`       | An account at a provider, with its type (Stocks and shares ISA, Workplace pension, ...). |
| `instruments`    | A fund, share or coin, shared by all accounts that hold it.                              |
| `holdings`       | What an account holds now.                                                               |
| `holding_values` | What an account held on a day.                                                           |
| `daily_values`   | What a whole account was worth on a day, cash included.                                  |
| `orders`         | A buy or a sell.                                                                         |
| `cash_flows`     | Money in or out that is not an order.                                                    |
| `prices`         | A closing price, for holdings whose provider gives no value.                             |
| `fx_rates`       | How much of a currency one pound bought on a day.                                        |
| `tax_years`      | What only the person knows about a tax year: their pension limit and pension total.      |

## What counts as growth

`cash_flows.kind` says why money moved, and `isExternalFlow` in core splits the kinds in two:

- **Paid in or taken out, so not growth:** `contribution`, `withdrawal`, `employer_contribution`, `tax_relief`, `government_bonus`, `transfer_in`, `transfer_out`.
- **Part of the return:** `dividend`, `interest`, `fee`, `tax`.

Three cases need care:

- The Lifetime ISA bonus is a `government_bonus`. It is kept apart from what you paid in, and it is not growth.
- A move between providers is a transfer, not a withdrawal and a new payment. It uses no ISA allowance. When both accounts are here, `counterpart_id` links the two sides.
- Amounts are signed: above zero is into the account, below zero is out of it.

How payments use up the ISA and pension allowances is in [allowances.md](allowances.md).

How each tax year's payments are added up: [money-in-and-out.md](money-in-and-out.md).

## Which value wins

`daily_values.source` says where a value came from. A value typed in by hand is never replaced by a connection, a file or a price. Otherwise the newest read of a day replaces the older one.

`cash_flows.source` works the same way. A payment that a connection or file gave can be corrected on screen, such as a transfer that it called a payment. It keeps its `ref` and becomes `manual`, so the next read finds it and leaves it alone.

## Changing the schema

Edit the schema, then make a migration and commit both:

```sh
pnpm --filter @finance/api db:generate
```

Never edit a migration that is on `main`: the app refuses to start on a database whose migrations differ from its files.

Migrations are numbered in one row. When two branches each add `0001_...`, the second one to merge has to make its own again: merge `main`, take `main`'s copy of `apps/api/drizzle`, and run the command above once more.
