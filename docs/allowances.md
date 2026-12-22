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
