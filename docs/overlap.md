# Overlap

The Overlap page answers one question: what do all these funds hold together, and how much of it is there twice? The sums are in [`packages/core/src/overlap.ts`](../packages/core/src/overlap.ts).

    amount in a company = the sum, over every fund, of its value × the company's weight in it
    overlap of two funds = the sum, over every company, of the smaller of its two weights

Two funds with an overlap of 60% have 60% of their money in the same companies, in the same amounts.

## What is looked into

- Every fund, ETF, share and bond in an account in pounds. The same fund in two accounts is one line.
- An investment account or pension of which only the value is known counts as one fund. Cash ISAs, bank accounts and crypto are left out, and so is cash in an investment account.
- **A fund without a list is never guessed.** It counts in the total, not in what was looked into, until you choose a fund like it (`STAND_INS`). That choice is yours, so the page shows it on the row.
- A fund that holds other funds is looked into as well, up to three deep. What cannot be seen is left out.
- Bonds and cash are added up by kind and country, not by who issued them.

## When two lines are one company

Two lines are the same company when they have the same ISIN, or the same name in the same country. The end of a name that only says what the company is in law, or which class of share it is, does not count: "Alphabet Inc Class A" and "ALPHABET INC CLASS C" are one.

A list names the country and the sector. A share that no list has gets its country from its ISIN, and has no sector.

## Worked example

£6,000 in World, £3,000 in America and £1,000 in Alpha itself:

| Company | World | America | Amount                            |
| ------- | ----- | ------- | --------------------------------- |
| Alpha   | 40%   | 60%     | £2,400 + £1,800 + £1,000 = £5,200 |
| Beta    | 35%   |         | £2,100                            |
| Gamma   | 24%   |         | £1,440                            |
| Delta   |       | 40%     | £1,200                            |
| Cash    | 1%    |         | £60                               |

World and America overlap by 40%: Alpha is the only company in both, and 40% is the smaller weight.

`packages/core/test/overlap.test.ts` checks these numbers.

## Where the lists come from

From the managers' own public sites, with no key: iShares ETFs ([`ishares.ts`](../apps/api/src/funds/ishares.ts), a new list every day) and every fund and ETF of Vanguard UK ([`vanguard.ts`](../apps/api/src/funds/vanguard.ts), a new list every month). The addresses are the ones their own fund pages read. They are not documented and can change without notice: the server then logs what it could not read and keeps the list it has.

- A fund is asked for by its ISIN once a week, the next day after a failure, and once a month when no manager knows it.
- The managers see the ISIN of a Vanguard or iShares fund, never an amount or an account.
- **A fund that follows its index through a swap has no list.** What it publishes is the shares it holds as security, which have nothing to do with its index. That is why Invesco and Amundi are not read: many of their ETFs work this way and their lists do not say which. Before you add a manager, check that its lists tell the two apart.
- BlackRock's funds other than ETFs publish their ten largest holdings only, so they have no list either.
