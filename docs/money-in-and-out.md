# Money in and out

The sums are in [`packages/core/src/paid.ts`](../packages/core/src/paid.ts), with no I/O. They read every stored payment (`PAYMENT_KINDS`), so a corrected payment corrects the history. Years are tax years, 6 April to 5 April.

| On screen       | Kinds                                                     |
| --------------- | --------------------------------------------------------- |
| You paid in     | `contribution`                                            |
| Added for you   | `employer_contribution`, `tax_relief`, `government_bonus` |
| Taken out       | `withdrawal`                                              |
| Transferred in  | `transfer_in`, apart from the sums above                  |
| Transferred out | `transfer_out`, apart from the sums above                 |

- **The headline is your own money:** what you paid in less what you took out. What was added for you is shown, but not in it.
- **Bank and savings accounts are not in the total.** Wages and spending are not money put into investments, and a payment from a bank to an ISA would count twice. Each one still has its own history.
- **A transfer between a bank account and an investment account** counts as paid in or taken out on the investment side. Any other transfer is only a move.
- **In the total, a transfer between two accounts here cancels out.** One from or to a provider that is not here is shown.
- **Taking money out of one account and paying it into another**, such as from a general account into an ISA, is both taken out and paid in. The headline stays right.
- Accounts in another currency than pounds are not in the total.
- **Only recorded payments count.** The screen names the accounts without any.
