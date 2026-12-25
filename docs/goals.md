# Goals

A goal is an amount that one account should reach by a day, such as a house deposit in a Lifetime ISA. You set it on the account's page, under Manage. The account then shows how far it is, and Overview lists every goal. The sums are in [`packages/core/src/goals.ts`](../packages/core/src/goals.ts).

## What is worked out

- **Needed a month** is what has to go in every month from now on to reach the target.
- **Paid in a month** is the average of the last 12 months, or since the first value when that is later. With less than 3 months of values it is not known yet, and neither is whether you are on track.
- **On track** means that you pay in at least what is needed. The amount beside it is what you would have on the day.
- **Growth** is what you type in: a guess for investments, or the interest rate for savings. It is a yearly rate, and none counts when the field is empty. Payments count from the end of their month.

## What counts as paid in

- Payments and withdrawals, employer payments, tax relief and bonuses. Transfers do not count, because they bring their money once.
- **Lifetime ISA:** the 25% government bonus is worked out from what you paid in, and a bonus that is recorded is not added again. The card says how much of the needed amount you pay yourself, and warns when that is more than the £4,000 a year that a Lifetime ISA takes.
- **Bank and savings accounts and cash ISAs** with no payments recorded: the change in value, less transfers and the interest you typed in.
- **Accounts kept from files that have no payments or cash**: what was bought less what was sold, and less dividends and interest, which are not new money.
- **Other investments with no payments recorded** count as nothing paid in. Their change in value is growth, or cannot be told apart from it.

## What is left out

- One account has one goal, and a goal is about one account.
- Inflation: the target is the amount of money on that day.
- Other yearly limits, such as the £20,000 for all ISAs together. [Allowances](allowances.md) has those.
- A home, a car or a debt has no goal.

## Example

A Lifetime ISA has £5,000 and should have £15,800 in 36 months, with no growth.

- £10,800 is missing, so £300 a month is needed: £240 from you and £60 of bonus.
- You paid in £2,880 over the last year. With the bonus that is £3,600, or £300 a month, so you are on track.

`packages/core/test/goals.test.ts` checks these numbers.
