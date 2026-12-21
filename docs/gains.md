# Gains and returns

The sums are in [`packages/core/src/growth.ts`](../packages/core/src/growth.ts) and [`holdings.ts`](../packages/core/src/holdings.ts). They have no input but what is stored, so a corrected value or payment corrects every figure.

## Growth of an account

Growth is the change in value that payments do not explain:

    growth = value at the end - value at the start - paid in - government bonus

What counts as paid in is `isExternalFlow` (see [data-model.md](data-model.md)). Dividends, interest, fees and taxes are part of growth. They are also shown on their own, for information.

- **It starts at the first recorded value.** What an account earned before that is not known, so it is not shown.
- **It is worked out between two recorded values.** A payment counts from the first value on or after its day.
- **A payment that is not recorded looks like growth.** The screen names the accounts that have no payments at all.
- **Bank and savings accounts have none.** Their balance falls when you spend, and that is no loss.
- **Values without cash.** A value made from prices, with no cash known, covers the investments only (`source` is `prices` and `cash_minor` is null). Between two of those, a buy counts as money in and a sale as money out.

## Return in percent

The return leaves out the effect of when you paid in (a time-weighted return). Between two values it is the growth divided by the money that was at work: the value before, plus each payment for the share of the days it was there (the modified Dietz method). The returns of all these steps are multiplied together.

For more than a year there is also a yearly rate: `(1 + return) ^ (365.25 / days) - 1`.

A provider that shows a simple or a money-weighted return gives another percentage for the same account. The gain in pounds is the figure to compare.

## Worked example

| Day         | What happened  | Value      |
| ----------- | -------------- | ---------- |
| 31 Dec 2025 | First value    | £10,000.00 |
| 31 Jan 2026 | Value          | £10,500.00 |
| 1 Feb 2026  | £1,000 paid in |            |
| 28 Feb 2026 | Value          | £11,385.00 |

- Growth: 11,385 - 10,000 - 1,000 = **£385**.
- January: 500 / 10,000 = 5%.
- February: the payment was there all 28 days, so 11,500 was at work. 11,385 - 10,500 - 1,000 = -115, and -115 / 11,500 = -1%.
- Return: 1.05 × 0.99 - 1 = **3.95%**.

`packages/core/test/growth.test.ts` checks these numbers.

## Several accounts together

Only accounts in pounds are added up. An account that starts later joins with its first value as money that was already there. An account with no new value keeps its last one. A transfer between two accounts cancels out when both sides are recorded.

## Gain on a holding

This is another question: what you hold now against what you paid for it.

    gain = value - cost

It leaves out dividends and anything already sold. When the provider gives no cost, it is worked out from the orders at average cost, but only if they add up to exactly the quantity held. Otherwise the cost stays unknown.
