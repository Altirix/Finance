# Forecast

The Forecast page, under Overview, says how likely it is that the money lasts after the person stops work. The sums are in [`packages/core/src/forecast.ts`](../packages/core/src/forecast.ts). They run in the browser; the server only keeps the plan.

## How it works

- **1,000 futures.** Each one gets its own ups and downs, month by month, from today to the last age of the plan. The chance is the share of futures in which every month could be paid for.
- **The same futures each time.** Nothing changes on its own between two visits but the accounts and the day, so a different chance comes from a different plan. Every future has a mirror image, in which each rise is a fall.
- **Today's money.** Growth is above inflation and before fees, and payments in, spending and the State Pension keep up with prices.
- **Fees come off the growth.** The yearly fees of the investments that the forecast counts, as a share of their value ([fees.md](fees.md)), are taken off the growth of every future. The page shows what they take off the usual balance.
- **Growth is what a usual future gets.** Half of them do better, half worse. In each month, growth is drawn from a normal distribution of its logarithm.
- **Poor, usual and good** are the futures that 10%, 50% and 90% are below, each looked up on its own at every age. So the lines are not one future, and the balances by kind do not add up to the total. The chart's bands go from 10% to 30% (poor), to 70% (usual) and to 90% (good).

## What counts

| Money                           | From    | Goes up and down |
| ------------------------------- | ------- | ---------------- |
| Cash ISAs, savings accounts     | now     | no               |
| ISAs, investments, crypto       | now     | yes              |
| Lifetime ISA                    | age 60  | yes              |
| Pensions                        | age 57  | yes              |
| State Pension, a yearly payment | its age | no               |

- Current accounts, homes, debts and accounts in another currency are left out. Savings accounts and crypto can be. The page names what it leaves out.
- Cash keeps up with prices and no more.
- Payments go in at the start of each month, until work stops.
- Spending starts when work stops. The State Pension, after tax, pays for it first, then cash, investments, the Lifetime ISA and pensions, in this order. A pot that is not open yet is not touched, so someone can run short with money in a pension. The page says so.
- State Pension that comes in while still working, or that is more than the spending, is not saved.

## Tax on pensions

Spending is typed after tax. What comes out of a pension has to pay for the spending and for the Income Tax on it. The sums are in [`pension-tax.ts`](../packages/core/src/pension-tax.ts).

- **A quarter of each withdrawal is free of tax**, until £268,275 has been. The rest is income. Nobody takes the whole tax-free part on the first day here. The month in which the limit is reached still has its quarter free, and the limit keeps up with prices, though no law says that it will.
- **The State Pension is income too**, and uses up the tax-free part of the bands first.
- **The bands are those of 2026/27**, for Scotland or for the rest of the UK. From £100,000 the Personal Allowance goes, so the rate there is 60%, or 67.5% in Scotland.
- **The bands are frozen until April 2031.** Prices are taken to rise by 2% a year until then, so in today's money each band starts lower. The whole forecast uses the bands as they will be on that day, also for the few years before it. After it they keep up with prices. The Scottish bands are treated alike, though Scotland sets most of them each year.
- **Each month is taxed as a twelfth of a year.** In a year in which a pension starts to pay halfway, the real tax is a little lower.
- **The two tax rows under "Your plan"** are for a year in which the pension pays for everything that the State Pension does not. While cash and ISAs last, less tax is due, or none.

Not counted: the Pension Tax Allowance, a small tax cut proposed for April 2027 to April 2030 for people whose income is about the State Pension. It is worth at most £94 a year. Tax-free cash that was taken before today is not known either, so someone who took it pays more than the page says.

## What it leaves out

- **Tax on interest, dividends and gains** outside ISAs and pensions, and on a pension's income while work goes on.
- **Crashes that last.** Each month is drawn on its own. Real bad years come together more often.
- **Mixes.** All investments grow and swing alike, whatever they are. Someone with many bonds can lower both figures.
- A Lifetime ISA used early (25% charge), payments into one, and yearly limits on what can be paid in.

## Figures to start with

All can be changed on the page. Checked on 22 December 2026.

- State Pension: [£241.30 a week in 2026/27](https://commonslibrary.parliament.uk/research-briefings/cbp-10139/), £12,547.60 a year. Not everyone gets the full amount.
- State Pension age: 66, 67 or 68 by date of birth, in whole years. The law has [68 phased in from 2044 to 2046](https://www.royallondon.com/guides-tools/pension-guides/pension-basics/state-pension-age-increase-what-you-need-to-know/), for people born from April 1977, and a review may change it.
- Pensions open at 57, [the lowest age from April 2028](https://www.gov.uk/government/publications/increasing-the-normal-minimum-pension-age-for-pensions-tax). A scheme can have another age.
- Growth of 4% a year above inflation, before fees, and a swing of 15% are a guess for a portfolio that is mostly shares. They are not a figure from a source.

- Income Tax: [the bands of 2026/27](https://www.gov.uk/income-tax-rates) and [those in Scotland](https://www.gov.uk/scottish-income-tax), [frozen up to April 2031](https://commonslibrary.parliament.uk/research-briefings/cbp-10250/), where the Pension Tax Allowance is explained too.
- Tax-free part of a pension: [25%, up to £268,275](https://www.gov.uk/tax-on-your-private-pension/lump-sum-allowance).

## The two answers under "To last in 9 of 10 futures"

- **Spend up to:** the most a year after tax, in steps of £100, with the rest of the plan as it is.
- **Or stop work at:** the earliest age, with the spending as it is.
