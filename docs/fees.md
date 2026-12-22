# Fees

The Fees page, under Overview, says what investments cost in a year at today's values. The sums are in [`packages/core/src/fees.ts`](../packages/core/src/fees.ts).

## What is added up

- **Platforms and pensions:** what a provider charges to hold an account. It is the fee you typed in, or else the published one below. A typed fee is a share of the whole value, up to a yearly limit if there is one, plus a fixed amount.
- **Funds:** the ongoing charge (OCF or TER) of each fund and ETF, times what you hold. The fund takes it itself, so it is never a payment. You type it in once for each fund, and it counts in every account that holds the fund.

A fee that is not known is named on the page and left out of the total. It is never guessed.

"Taken in the last 12 months" is a check, and is not added to the total. It has the fees that providers list as payments (`cash_flows` of the kind `fee`), and the fees and stamp duty of orders. A platform fee that a provider lists is in both.

## What is left out

- Current and savings accounts, cash ISAs, accounts with nothing in them, and accounts in another currency.
- Currency conversion, and what a fund pays to buy and sell.
- Costs of an investment trust. It is a share to this app, and its charge is not asked for.

## Published fees

Checked on 22 December 2026. Change them in `publishedFee`.

| Provider                                                                                                                                                                                     | Funds                                                   | Shares and ETFs                            |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------ |
| [Trading 212](https://helpcentre.trading212.com/hc/en-us/articles/11471996799517-What-are-the-fees-in-the-Invest-and-ISAs)                                                                   | none                                                    | none                                       |
| [InvestEngine](https://investengine.com/costs)                                                                                                                                               | none                                                    | none, for a portfolio you manage yourself  |
| AJ Bell ([ISA](https://www.ajbell.co.uk/isa/stocks-shares-isa/charges), [SIPP](https://www.ajbell.co.uk/pensions/sipp/charges), [dealing](https://www.ajbell.co.uk/dealing-account/charges)) | 0.25% to £250,000, 0.1% to £500,000, then none          | 0.25%, at most £42 a year (£120 in a SIPP) |
| [Hargreaves Lansdown](https://www.hl.co.uk/help/income-and-fees/fees-explained/fee-changes), not its Lifetime ISA                                                                            | 0.35% to £250,000, 0.25% to £1m, 0.1% to £2m, then none | 0.35%, at most £150 a year                 |

- Crypto exchanges and wallets have no yearly fee: they charge for trades.
- Cash in an account has no fee.
- With no list of what an account holds, all of it counts as funds, which have no limit. The real fee can be lower.
- Every other provider has to be typed in. Some, such as Vanguard and Freetrade, charge once for all your accounts together, so type it on one of them.

## Example

An AJ Bell ISA with £10,000 in a fund that charges 0.22% and £30,000 in ETFs that charge 0.1%:

- Platform: 0.25% of 10,000 is £25. 0.25% of 30,000 is £75, but at most £42. Together £67.
- Funds: £22 and £30, so £52.
- In all £119 a year, or 0.3% of £40,000.

`packages/core/test/fees.test.ts` checks these numbers.
