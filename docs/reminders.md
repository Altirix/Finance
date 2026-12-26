# Reminders

Overview lists what needs doing soon, and each row opens the screen where it is done. The rules are in [`packages/core/src/reminders.ts`](../packages/core/src/reminders.ts). Nothing is stored: a reminder goes away once it is done or no longer true.

| Reminder                       | Shown                                                                                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A connection has stopped       | When a read failed with a problem that only you can solve, such as a refused key. A provider that is busy or does not answer is tried again by the app.                        |
| Sign in to a bank again        | From 14 days before the sign-in ends. Only Enable Banking says when that is, and only for a sign-in made since the app keeps the day.                                          |
| A bill is more than you have   | When it is due in the next 14 days and [the balance after it](spending.md#bills) is below zero. One for each account: the first such bill.                                     |
| A regular saver ends           | From 30 days before, until you remove the saver or enter the new one.                                                                                                          |
| ISA or Lifetime ISA money left | From 30 days before 5 April, for the kinds of ISA you have in the app. The amount is what [Allowances](allowances.md) shows, so payments not recorded here make it too high.   |
| History is missing             | When files could fill in what [is not on record](connections.md#missing-history) of an account. It is the last in the list, and stays away once you press "Stop reminding me". |

They are shown in the app only. Nothing is sent to your phone or by email.
