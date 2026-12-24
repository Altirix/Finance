# Comparison with an index

How it grew, under Overview, also answers one question: would the same money have done better in a simple index fund? The sums are in [`packages/core/src/benchmark.ts`](../packages/core/src/benchmark.ts), on top of the growth sums ([gains.md](gains.md)).

    ahead = value of the investments - value of the same payments in the index

## Which index

The page starts with the FTSE All-World, and "Compare with" changes it. `BENCHMARKS` lists the choices. Each one is a real fund that follows the index, so its running costs count, as they do for anyone who buys it. A fund on that list has to:

- be quoted in pounds or pence in London, so there is no exchange rate to add,
- keep its dividends (accumulating), so its price alone is the whole return.

A share split of the fund would look like a loss. If one happens, delete the fund's rows in `benchmark_prices`, and the next run reads them again.

## The same payments

- The value at the start buys units of the fund at that day's price.
- Each payment buys units on its own day, and money taken out sells them. What counts as a payment is the same as for growth: a government bonus and tax relief go into the index too.
- **Each account is compared up to its own last value.** A pension typed in every three months would otherwise stand still beside an index that moves every day.
- **Nothing is guessed.** A day without a price uses the last one of the 7 days before. Prices from before a longer gap are not used, and values before the first price are left out. The free plan of the price service gives one year of history, and the app keeps what it has read, so the comparison grows longer from there.
- Bank and savings accounts and accounts in another currency are left out, as in the growth of all accounts.

Someone who took out more than the index would have been worth has a value below zero there. That is right: it is what the index would still owe to pay for it.

The two returns in percent are both worked out as in [gains.md](gains.md), over the same days, so they leave out when money was paid in. The amount ahead or behind includes it. The two can disagree, for example after a large payment just before a fall.

## Worked example

The account of [gains.md](gains.md), and a fund at 100, 104 and 105:

| Day         | What happened  | Investments | Fund price | Units  | In the index |
| ----------- | -------------- | ----------- | ---------- | ------ | ------------ |
| 31 Dec 2025 | First value    | £10,000.00  | 100        | 100    | £10,000.00   |
| 31 Jan 2026 | Value          | £10,500.00  | 104        | 100    | £10,400.00   |
| 1 Feb 2026  | £1,000 paid in |             | 104        | 109.62 |              |
| 28 Feb 2026 | Value          | £11,385.00  | 105        | 109.62 | £11,509.62   |

- Ahead by £100 at the end of January, behind by **£124.62** at the end of February.
- Return: 3.95%, against 5% for the index.

`packages/core/test/benchmark.test.ts` checks these numbers.

## Where prices come from

EODHD, with the key that also prices accounts kept from files ([connections.md](connections.md#prices-for-accounts-kept-from-files)). It takes one request a day, and one more when you pick another index.
