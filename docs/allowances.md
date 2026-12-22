# Allowances and tax

The sums are in [`packages/core/src/allowances.ts`](../packages/core/src/allowances.ts), with no I/O. The API gives them every payment and what is in `tax_years`.

A tax year runs from 6 April to 5 April in London and is named by the year it starts in: 2026 is 2026-27.

## Adding a year

Limits are a table, one line for each tax year. When a new year's limits are published, add its line. Until then the app uses the last known ones and says so on screen. The table also has the tax-free dividends and capital gains. Their tax rates are in `dividends.ts` and `capital-gains.ts`: add a line there when they change.

Checked on 21 December 2026: [pension rates](https://www.gov.uk/government/publications/rates-and-allowances-pension-schemes/pension-schemes-rates), [ISA limits](https://www.which.co.uk/money/savings-and-isas/isas/guides/cash-isas/cash-isa-rules-and-allowances). The £12,000 cash ISA limit planned for April 2027 was dropped.

## ISAs

- Every `contribution` to any ISA counts towards the one total. A bonus, a transfer, dividends and growth do not.
- A Lifetime ISA payment counts towards its own limit and the total. What is left of it is never more than what is left of the total.
- The Lifetime ISA bonus is 25% of what was paid in. It arrives weeks later, so the app shows what the year's payments earn and what was received in the year apart.
- A transfer into a Lifetime ISA from another kind of ISA uses the Lifetime ISA limit, not the total. This needs both accounts in the app.
- A withdrawal gives nothing back, unless the account is marked flexible. Then only the net of the year's payments and withdrawals counts, and never less than zero. That follows [HMRC's order](https://www.gov.uk/guidance/manage-isa-subscriptions-for-your-investors). Money of earlier years that was taken out can only go back into the same ISA; the app does not show that extra room.

## Pensions

- Your payments, employer payments and tax relief all count: the limit is on the [amount with tax relief](https://www.gov.uk/hmrc-internal-manuals/pensions-tax-manual/ptm053200). A transfer does not.
- Tax relief counts in the year of its date here. Give it the date of the payment it belongs to.
- Unused allowance of the three years before can be added, [this year first, then the oldest](https://gov.uk/hmrc-internal-manuals/pensions-tax-manual/ptm055100). A year that went over its own limit already used some of the years before it.
- An earlier year counts only after the person gives its total. The app cannot know that every payment is recorded, or that they were in a pension that year, and showing too much room could cost them tax.
- A lower limit is set by the person: `tapered` for a high income, with their own amount, or `drawn` after taking taxable money from a pension. With `drawn` nothing is carried forward to or from that year. The full rule has a second allowance for defined benefit pensions, which the app does not cover.

## Interest

The sums are in [`packages/core/src/interest.ts`](../packages/core/src/interest.ts).

- Every `interest` above zero in a general, savings or current account counts, on the day it was paid. ISAs and pensions are free of tax. Crypto rewards are stored as `interest` too, but the savings allowance does not cover them.
- The [personal savings allowance](https://www.gov.uk/apply-tax-free-interest-on-savings/how-much-is-tax-free) is £1,000 at the basic rate, £500 at the higher rate and nothing at the additional rate. The person chooses the band for each tax year, because the app does not know their income. Until then no allowance is shown.
- Interest charged, such as on an overdraft, is [not taken off](https://www.litrg.org.uk/savings-property/tax-savings-and-investments/tax-savings-income).
- With other income under £17,570, part or all of the £5,000 starting rate for savings can apply as well, and an unused personal allowance covers interest too. The app says so but does not work it out.
- Interest in another currency is not in the total. The screen says when there is some.
- A bond fund can pay out interest that its platform calls a dividend. It is taxed as interest, but the app leaves it out.

Checked on 21 December 2026. The [tax rates on savings rise in April 2027](https://taxscape.deloitte.com/uk-budget/budget-2026/measures-budget-2026/savings-and-property-income-tax-rate-increases.aspx), but this allowance stays the same.

## Dividends

The sums are in [`packages/core/src/dividends.ts`](../packages/core/src/dividends.ts).

- Every `dividend` outside ISAs and pensions counts, on the day it was paid. One that was reversed is taken off again.
- The [dividend allowance](https://www.gov.uk/tax-on-dividends) is £500 since 2024-25. It is the same for every tax band.
- The estimate is what is above the allowance, at the rate of the band chosen for the year. An unused personal allowance would make it less.
- The amount is what the provider recorded. When foreign tax was already taken off, the dividend to report is higher.
- An accumulation fund pays nothing out, but its dividends are taxed too. The app does not know them and says so.

## Capital gains

The sums are in [`packages/core/src/capital-gains.ts`](../packages/core/src/capital-gains.ts). Which purchase a sale is matched with is in [gains.md](gains.md).

- **Sales** are those outside ISAs and pensions, crypto included. All sales of one holding on a day are one.
- **Losses of the year** come off its gains first, all of them, even when that leaves some of the tax-free amount unused. [CG21520](https://www.gov.uk/hmrc-internal-manuals/capital-gains-manual/cg21520) has examples, and the tests check one.
- **The tax-free amount** (annual exempt amount) comes next. What is left of it is lost at the end of the year.
- **Losses of earlier years** come last, and only [down to the tax-free amount](https://www.gov.uk/capital-gains-tax/losses). The rest is kept for later years.
- The app works earlier losses out from the sales here, from 2017-18 on. The person can give another amount for a year, such as when older losses are not in the app or were never reported. It counts for that year and those after it. A loss has to be reported within 4 years of the end of its tax year.
- **The estimate** uses the band chosen for the year: 18% or 24%. A gain that goes past the basic band is taxed at 24% for that part, which the app cannot tell. The [rates went up on 30 October 2024](https://www.gov.uk/guidance/capital-gains-tax-rates-and-allowances), so for 2024-25 the losses and the tax-free amount come off the later gains first, which saves the most.
- **A report to HMRC** may be needed when [gains before losses are above the tax-free amount, or sales above £50,000](https://www.litrg.org.uk/savings-property/capital-gains-tax/capital-gains-tax-reporting). Before 2023-24 the second limit was four times the tax-free amount.
- Sales of unknown cost are listed but not in any sum. Accounts in another currency are left out, and the screen says when one sold something.
- Fees are in the cost of a purchase and taken off what a sale brought in. A tax return wants them as costs, which gives the same gain.
- UK government bonds and most sterling company bonds are free of this tax. The app cannot tell them apart, so it counts them.

## Tax return figures

Tax return figures shows one tax year in the words of the Self Assessment return, to copy from. The split is in [`packages/core/src/tax-return.ts`](../packages/core/src/tax-return.ts); the sums are the ones above.

- **Interest** is all "untaxed UK interest". Each account is taken to be in the UK.
- **Dividends** are placed by the first two letters of the ISIN, the country of registration, and the kind of holding. `GB` shares are dividends from UK companies, `GB` funds are [other dividends](https://assets.publishing.service.gov.uk/media/6a9ea8a5df4246cf45e469e0/SA150_Notes_2026.pdf), and every other country is foreign. Many ETFs are Irish, so theirs are foreign. With no ISIN the person places it.
- The app cannot tell an investment trust (other dividends) from a company, or a bond fund's interest from a dividend. The screen says so.
- **Sales** are [listed shares and securities](https://assets.publishing.service.gov.uk/media/6a02e5df4fb0713aa63ea77c/SA108-Notes-2026.pdf), which includes funds. Crypto has [its own part since 2024-25](https://www.icaew.com/insights/tax-news/2025/oct-2025/cgt-tips-for-202425-tax-returns); before, it was other property. The app does not know which shares are unlisted, such as those on AIM.
- **A disposal** is all sales of one holding on a day.
- Box numbers are not shown, because they change between years.

Checked on 22 December 2026: [dividend rates](https://www.gov.uk/government/publications/rates-and-allowances-income-tax/income-tax-rates-and-allowances-current-and-past), [capital gains rates and tax-free amounts](https://www.gov.uk/guidance/capital-gains-tax-rates-and-allowances). The Autumn Budget 2026 changed neither for these accounts.
