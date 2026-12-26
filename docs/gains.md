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
- **Values without cash.** A value made from prices, with no cash known, covers the investments only (`source` is `prices` and `cash_minor` is null). Between two of those, a buy counts as money in and a sale as money out. A dividend counts as money out and a fee as money in, so both stay in the growth: a dividend that buys more is not paid in. On the day the cash becomes known, it counts as money in and not as growth.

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

## Realised, unrealised and dividends

The Gains page and each holding split the gain on holdings in three:

- **Realised:** what sales brought in, less what those units had cost. It belongs to the tax year of the sale.
- **Unrealised:** value less cost of what is still held. It is a figure of today, so it has no year.
- **Dividends:** paid out, whether they were reinvested or not. A reinvested one also adds to the cost of the holding, so it is not counted twice.

The total is not the growth of an account: growth also has interest and account fees, and starts at the first recorded value.

**What a sale cost** depends on where the holding is ([`gains.ts`](../packages/core/src/gains.ts), [`matching.ts`](../packages/core/src/matching.ts)):

- **In an ISA or a pension:** the average cost in that account.
- **Everywhere else, crypto included:** HMRC's matching, over all those accounts as one. A sale is matched with purchases of the same day, then with purchases in the 30 days after it (the earliest sale first), then with the average cost of the rest (the section 104 holding). See [HS284](https://www.gov.uk/government/publications/shares-and-capital-gains-tax-hs284-self-assessment-helpsheet/hs284-shares-and-capital-gains-tax-2026), [CG51560](https://www.gov.uk/hmrc-internal-manuals/capital-gains-manual/cg51560) and [CRYPTO22200](https://www.gov.uk/hmrc-internal-manuals/cryptoassets-manual/crypto22200).

Providers give the average cost of what is left in each account. When the matching gives another one, also because two accounts paid different prices, the difference moves from realised to unrealised or back, and the page says so. The total stays the same.

**Orders have to be complete.** They must add up to exactly what is held now. If they do not (an older order or a transfer from another provider is missing), the sales are counted as of unknown cost and left out, never guessed.

### Splits and mergers

Units can come or go without money (`share_moves`, [`share-moves.ts`](../packages/core/src/share-moves.ts)). What you paid stays the same, and nothing is sold:

- **Split or bonus shares:** more or fewer units with the same cost.
- **Merger:** the units of one holding go out and those of another come in. The new ones take over the average cost of the old ones. For example, 10 shares that cost £500 become 17 shares of the buyer. If you already had 3 of those for £100, you now have 20 that cost £600.

The two sides of a merger are found by their dates: one holding out and one in, at most 14 days apart. With several at once, or with one side missing, nothing says which belongs to which, so the cost stays unknown. Cash paid for a part of a share is not taken off the cost. A merger for both cash and shares is not worked out.

SnapTrade gives these moves. AJ Bell's files call them "removal of stock" and "receipt of stock": they count as moves on an account that SnapTrade reads, and are still a sale and a purchase on one kept from files alone.

The yearly exempt amount and losses carried forward are on the Gains page too: see [allowances.md](allowances.md). Neither is a tax return. The app does not know about accumulation fund income, mergers paid partly in cash or time spent living abroad.

### Example

| Day         | Order   | Total     |
| ----------- | ------- | --------- |
| 10 Apr 2026 | Buy 100 | £1,000.00 |
| 1 Jun 2026  | Sell 40 | £600.00   |
| 15 Jun 2026 | Buy 10  | £140.00   |

The 70 units left are worth £1,050.

- **By HMRC's rules:** 10 of the 40 are matched with the purchase two weeks later (£140), and 30 with the first one (£300). Realised: 600 - 440 = **£160**. The 70 left cost £700, so unrealised is **£350**.
- **In an ISA:** the 40 cost £400. Realised: **£200**. The 70 left cost £740, so unrealised is **£310**.
- Both ways the whole gain is £510.

`packages/core/test/gains.test.ts` checks these numbers, and two examples of HS284.
