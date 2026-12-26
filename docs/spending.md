# Spending and bills

Both use the payments that a bank connection reads, and what the Trading 212 card paid (`bank_payments`). They are kept apart from `cash_flows`: spending is neither a payment into an investment nor its return, so it changes no gain, allowance or yearly total. The sums are in [`spending.ts`](../packages/core/src/spending.ts) and [`bills.ts`](../packages/core/src/bills.ts).

## A payment's category

The first of these that says something wins:

1. **You.** The category you picked for that one payment.
2. **A rule.** A rule has a text and a category, and fits a payment whose name or details have the text in them. When several fit, the longest text wins.
3. **A pair.** The same amount left one of your accounts and arrived in another within 3 days: a transfer.
4. **The bank.** What Starling or Monzo calls it, or the kind of shop that a card payment names.
5. **Money that came in** is income. Anything else is "Not sorted".

Rules are applied when the payments are read from the database, so a new rule also sorts the old ones.

## A month

- **Spent** is every payment out, less refunds. A refund comes off its category.
- **Income** and **Savings and transfers** are not spending.
- **The month before** is counted up to the same day while a month is still running. It is left out when the payments do not go back to its start.
- Accounts in another currency are left out, and the screen says so.

## Bills

A bill is due on a day and then every week, month or year from it. A bill for the 31st is due on the last day of a shorter month. Money that comes in, such as wages, is a bill with an amount above zero.

What is still to come, for the next 31 days:

- **The bank's payments are read** (the newest is at most 14 days old): a bill counts until its payment is seen. A payment fits when it has the bill's text, goes the same way, and is at most 7 days early or late (5 for every two weeks, 2 for every week). One payment settles one bill, the closest in amount. A bill that is not seen after 7 days is dropped.
- **Otherwise** a bill counts when it is due after the day of the last balance.

**The balance after a bill** is the last balance, plus and minus what is due up to then. Other spending is not in it.

Example: £500.00 today, rent of £400.00 tomorrow, energy of £150.00 in three days, wages of £1,000.00 in a week. The account should hold £100.00, then −£50.00, then £950.00. The screen warns that it goes below zero.

**Found in your payments** lists payments to one name that come back on a rhythm: 3 for a month, a quarter or half a year, 2 for a year, and 4 of the same amount for weeks. Amounts may differ by up to 40%, as energy bills do.
