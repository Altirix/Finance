# Target mix

The Mix card on Holdings shows what your money is in, beside the split you want, and what to add to next. The sums are in [`packages/core/src/mix.ts`](../packages/core/src/mix.ts), and what counts is in [`apps/api/src/db/mix.ts`](../apps/api/src/db/mix.ts).

    gap = everything sorted × the target − what you have

The card shows both percentages of each part. The part with the largest gap is the one to add to next. A gap under 1% of the whole counts as on target.

## What counts

- **Shares and bonds:** what is inside your funds, from the same lists as the Overlap page ([overlap.md](overlap.md)), and the ones you hold directly.
- **Cash:** savings accounts, cash ISAs, the cash in an investment account when its provider or file says how much, and the cash that funds hold.
- **Crypto:** coins, and a crypto account of which only the value is known.
- **Left out:** current accounts, because that money is for spending; homes, cars and debts; and accounts in another currency.

A fund or pension without a list is not guessed. Its value shows as "Not sorted yet" and is in no percentage, until you choose a fund like it on the Overlap page. There is no such choice for gold.

## Worked example

You own £20,000 and want 80% shares, 10% bonds and 10% cash:

| Part   | Now          | Target       | Gap             |
| ------ | ------------ | ------------ | --------------- |
| Shares | £14,000, 70% | £16,000, 80% | £2,000 to add   |
| Bonds  | £1,000, 5%   | £2,000, 10%  | £1,000 to add   |
| Cash   | £5,000, 25%  | £2,000, 10%  | £3,000 too much |

Shares are next. The gaps are for moving what you have. When you add new money instead of moving it, the whole grows, so each target grows a little too.

`packages/core/test/mix.test.ts` checks these numbers.
