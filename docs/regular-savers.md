# Regular savers

A regular saver pays a high rate on a small amount each month, usually for a year. The planner under More says how much to pay into which one each month, and what stays in easy access until then. The sums are in [`packages/core/src/savers.ts`](../packages/core/src/savers.ts). The person types the rates in.

## What the plan does

- It looks 12 months ahead, from this month on, and gives the most interest after tax for the rates as they are now. A rate that changes needs a new look.
- **Money** is what can be paid in now, what is added each month from next month on, and what an open saver pays out when it ends. Everything waits in easy access until it is paid in.
- **A payment stays until the saver ends.** The plan never takes money out early, also where that is allowed.
- **A saver that is due every month** is opened only when the money covers its minimum each month. When it is open already, its minimum comes first, also when its rate is poor.
- **A saver that is not open** starts this month. The plan does not open one again after it ends: add the new one to the list then.
- **Too little better than easy access after tax:** the saver is not used, and the screen says so.

## The sums

- A payment earns the yearly rate for each month until the saver ends, or until the plan does: £200 a month at 8% for a year is £200 × 8% × (12 + 11 + ... + 1) / 12 = £104. A provider counts days, so it can differ by a little.
- Interest paid out on the way is not paid in again.
- "Extra interest" is what the plan earns less what the same money earns when all of it stays in easy access. Interest on what is in the savers already is in neither.
- Tax is one rate for the whole plan, chosen by the person: none while their interest stays within the [savings allowance](allowances.md#interest), or the rate of their band in the tax year in which the plan ends. From April 2027 that is [24%, 44% or 49%](https://www.gov.uk/government/publications/income-tax-changes-to-tax-rates-for-property-and-savings-income/income-tax-changes-to-tax-rates-for-property-and-savings-income), after the Budgets of 2025 and 2026 each added 2% (checked on 25 December 2026).
- The interest towards the savings allowance is only this plan's, over its 12 months. It can be paid in two tax years, most of it when a saver ends, and other savings count too.
- An easy-access cash ISA has no tax, so for someone who pays tax on interest it can beat a saver with a higher rate.

## Why it is the best plan

Filling the best rate first is not always right: money can be worth more for 12 months at a slightly lower rate than for 10 months at the best one. So the plan is worked out as a flow of money through the months, and changed until no change earns more. For savers that are due every month, it compares opening them with leaving them alone. The tests compare it with every possible plan for small amounts.
