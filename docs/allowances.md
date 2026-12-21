# Allowances

The sums are in [`packages/core/src/allowances.ts`](../packages/core/src/allowances.ts), with no I/O. The API gives them every payment and what is in `tax_years`.

A tax year runs from 6 April to 5 April in London and is named by the year it starts in: 2026 is 2026-27.

## Adding a year

Limits are a table, one line for each tax year. When a new year's limits are published, add its line. Until then the app uses the last known ones and says so on screen.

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
