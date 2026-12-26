# Adding a provider

A provider turns what a service or a file says into `AccountData`, and [`record.ts`](../apps/api/src/db/record.ts) stores it. A provider never touches the database. The types are in [`apps/api/src/providers/types.ts`](../apps/api/src/providers/types.ts).

There are two kinds:

- A **`Connector`** reads accounts over the internet with a key. One connection can return several accounts.
  - `readNow` returns what every account holds and is worth. The person waits for it when they connect, so it takes seconds.
  - `readHistory` returns orders and cash flows, one part at a time. It runs in the background after `readNow`. Return a `cursor` that says where to go on, and `more: true` until the end. Each part is stored before the next one is asked for.
- A **`FileReader`** reads one kind of CSV file you exported. It is found by the file's columns, so a provider with two exports has two readers.

## Steps

1. If it is new, add the provider to `INSTITUTIONS` in `packages/core/src/accounts.ts`, with the account type it is mostly used for. A connector whose id is an institution's is offered when an account there is added; one that reads accounts held elsewhere lists those institutions in `reads`.
2. Write the connector or reader in `apps/api/src/providers/<id>.ts`.
3. Add it to the list in `apps/api/src/providers/registry.ts`.
4. In `steps`, write a web address in small letters with no `https://`, such as `example.org/keys`: the form makes it a link.
5. Set `untested: true` until someone has read a real account with it: the form then warns the person.
6. Test it with made-up answers or files. This repository is public, so never commit a real export, balance or key, not even an old one. Example files go in `apps/api/test/fixtures`. `cells.ts` reads UK dates and amounts, and makes refs.

## What to get right

- **References.** `ref` on an order or a cash flow must be the provider's own id, the same each time and the same from its API and its file. That is how a second read adds nothing twice. If a file has no ids, build one from the parts that never change, and count rows that are the same in every part.
- **Instruments.** Give the ISIN whenever there is one: the same fund at two providers is then one instrument.
- **Pence.** Divide a price in GBX by 100 and say GBP.
- **Account currency.** Totals are in the account's currency. `record.ts` refuses data in another one.
- **Leave out what is not covered.** An empty `holdings` list means that nothing is held. No `holdings` at all means that the source does not say, and the stored list stays.
- **One line per instrument.** Add up lots of the same fund before returning them.
- **Use `context.fetch`, `context.signal` and `context.wait`,** not the global `fetch` or a timer, so tests can answer and a read can be stopped. `send` in `http.ts` does this and names the common problems.
- **Look back a little.** `readInParts` in `walk.ts` keeps the cursor for a list that goes from new to old, and does this. On a later read, start some days before the last one: orders fill and payments clear late. The same `ref` adds nothing twice.
- **Missing history.** Name the provider of a new file reader in `FILES` of [`gaps.ts`](../packages/core/src/gaps.ts), and how to get its files in `WHERE` of `ImportFiles.tsx`. The app then asks for them when history is missing.
- **Rows you do not know.** A file reader puts them in `skipped`, and the person sees them before importing. Never guess what a payment was.
- **Holdings from files.** Return the orders; the app works out what is held (docs/data-model.md, "Accounts kept from files").

## SnapTrade

[`snaptrade.ts`](../apps/api/src/providers/snaptrade.ts) reads every broker that the person connects at [SnapTrade](https://docs.snaptrade.com). Most have no API for their customers. The person signs in to the brokers there, and gives Finance a Personal API key.

- **Several accounts, one key** (`manyAccounts`). Each keeps the broker's name and is added on the first read. The daily read adds none, so a deleted account stays away; "Add new accounts" does.
- **A signed-out broker** gives an account with `problem: 'sign_in_again'` and no data, and one where SnapTrade could trade gives `key_too_powerful`. The other accounts are read as usual.
- **In pounds.** Dollars are turned into pounds with Kraken's public price, of now for a value and of the moment for an order. What a holding in dollars cost is left unknown, and is worked out from the orders.
- **Splits and mergers.** A split, or another transaction with units and no amount, is a `shareMoves` row, unless it is a transfer from another broker, whose cost is not known. Raise `HISTORY_VERSION` when the code starts to read something it left out before: every connection then reads its whole history once more.
- **No ISIN.** A fund that you also hold at another provider shows as two instruments, and HMRC's matching treats them apart.
- **Any broker** is read. One that is not in `BROKERS` is at "Bank or other", with the broker's name in the account's name. To give it its own name, add a line in `BROKERS` and one in `INSTITUTIONS`.

## Trading 212

[`trading212.ts`](../apps/api/src/providers/trading212.ts) reads one account for each key (`keyPerAccount`). Its list of transactions gives a card payment as a withdrawal with no shop, so [`trading212-card.ts`](../apps/api/src/providers/trading212-card.ts) reads the names from a CSV report. It asks for one only when money left the account or the card was used before. The withdrawal stays a cash flow, because the account's value falls by it; the row of the report is a bank payment, for Spending only. The columns follow what Trading 212's customers describe, so check them first against a real report.

## Interactive Brokers

[`interactivebrokers.ts`](../apps/api/src/providers/interactivebrokers.ts) reads a report (Flex Query) that the person sets up. `readNow` reads the report's own period with its orders and payments, a year at most; `readHistory` goes back a year at a time, once. The account stays in its base currency, because every row gives its rate. Investments moved in from another broker are not read.

## Looked at and left out

- **Capital.com, Tradier:** a key of your own can always trade. Neither has one that only reads.
- **IG:** you sign in with the user name and password you trade with, and its guide names no key that only reads.
- **Saxo:** a sign-in ends after about 40 minutes unless it is renewed, so a daily read would need a new one each day.
- **Questrade, Zerodha, Upstox, TradeStation:** through SnapTrade.
- **InvestEngine, Lightyear, Freetrade:** no public API. Freetrade and InvestEngine have files.
- **Hargreaves Lansdown, Vanguard UK:** through SnapTrade. Their files do not name an investment by an id, so they are not read.

## A provider with its own sign-in

Give the connector `signIn` when the provider gives no key to paste. The person types in the `credentials` of an app that they registered there, then goes to the provider and comes back to `/more/connections/signed-in`, which is the redirect URL that the form shows.

- `start` returns the provider's page, or `choices` when the person has to choose first, such as a bank. It is then called again with the `choice`.
- `finish` turns the code into everything that `readNow` needs, and that is stored instead of what was typed.
- When a renewed token ends the old one, call `context.keep` before you use the new one.
- `not_approved` keeps the sign-in open, so the person can allow it in the bank's app and press Finish again. `consent_ended` asks for a new sign-in.
- A sign-in that is under way is kept in memory for 30 minutes.

## Crypto exchanges through ccxt

[`exchanges.ts`](../apps/api/src/providers/exchanges.ts) reads 13 exchanges with one connector and [ccxt](https://docs.ccxt.com), which signs the requests and turns each exchange's words into common ones. Only `ccxt-client.ts` touches the library. It is loaded with the first read, because it takes half a second and 140 MB.

- **Another exchange** is a line in `EXCHANGES`, one in `ExchangeId` and one in `INSTITUTIONS`, and a story in `exchanges.test.ts`. The line says how long a period and how many rows one answer can have: look those up in the exchange's own documentation, not in ccxt.
- **Full answers.** Exchanges do not agree on which rows they leave out, so a period with a full answer is asked for again in halves.
- **By pair.** Some list trades only for one pair of coins. The first read asks for every pair with a common quote, and later ones for those that are held or were traded.
- **Keys.** Where the exchange tells what a key can do, `checkKey` refuses one that can do more than read. For the others the steps ask the person to look.
- **Left out:** Gemini closed its UK accounts. KuCoin, HTX, WhiteBIT and Luno have no list of trades or deposits that can be read back to the start.
- Kraken and Binance have connectors of their own, which read more than ccxt does.

## Crypto apps and wallets

- [`coinbase.ts`](../apps/api/src/providers/coinbase.ts) lets ccxt sign the requests, and reads each wallet's transactions itself: simple purchases and rewards are not in the list of trades. A purchase by card also gets a payment in, because that money has no row of its own.
- [`bitpanda.ts`](../apps/api/src/providers/bitpanda.ts) also holds shares, funds and metals. Bitpanda documents the fields of an operation but not its types, so rewards and fees are told by the words in the type. Check that first against a real account.
- [`bitcoin.ts`](../apps/api/src/providers/bitcoin.ts) and [`ethereum.ts`](../apps/api/src/providers/ethereum.ts) read public addresses. Set `keyless` on a connector that takes no key, and the form does not speak of one. Bitcoin that moves between your own addresses is a transfer out and one in. Tokens are found by their contract, never by name: anyone can send a worthless token called USDT.

## Banks

[`bank.ts`](../apps/api/src/providers/bank.ts) has what banks share. Each one gives its accounts under one token (`manyAccounts`).

- **Balance and payments.** `bankHistory` stores every payment as a bank payment ([spending.md](spending.md)), and interest as a cash flow too, because it counts against the savings allowance. Leave out what is pending, and moves into a pot or Space whose money is in the balance.
- **Categories.** What a bank calls a payment becomes one of ours in [`bank-categories.ts`](../apps/api/src/providers/bank-categories.ts). A word that is not there says nothing.
- **Starling** has a token of its own for each customer. It says what a token may do, so one that can pay is refused. Spaces are in the balance.
- **Lunch Flow** reads most other UK banks, and costs money. It does not say which accounts are credit cards, or what a payment is: interest is a payment into the account that starts with a bank's words for it. A broker that it reads through SnapTrade is left out.
- **Wise** gives personal tokens no statements in the UK, so there are only balances. Each currency and jar is an account.
- **Monzo** has no permission that only reads, so the code sends nothing but GET besides the sign-in. Pots are in the balance. Its payments are not read: their documentation does not say which are interest.
- **Enable Banking** reads some UK banks. The person registers an app there and links their own accounts to it, which needs no contract. `/aspsps` lists the banks, so the form asks which one. One connection is one bank, and its consent ends after 180 days at most.
- **No API for one person:** Plaid's free plan has only US and Canadian banks, GoCardless takes no new customers, and TrueLayer gives individuals no live access.

## When it fails

- A connector throws `ConnectorError` with one of the problems in `packages/core/src/connections.ts`. After `busy` in the history, the app waits and asks again. The message is logged, so it must hold no key and nothing from the answer.
- A file reader throws `FileProblem`. The person reads the message, so say what is wrong and on which line.

Ask for view-only keys, and refuse a key that can do more with `key_too_powerful` where the provider tells. The app never trades or moves money.

## The daily read

[`connections/service.ts`](../apps/api/src/connections/service.ts) decides which connections are due, runs the reads and stores what went wrong. [`connections/daily.ts`](../apps/api/src/connections/daily.ts) is the app's one timer: add any other daily job to its `jobs` in `main.ts`.

## Crypto accounts

They are kept in pounds. `crypto.ts` turns balances, trades and transfers into `AccountData`, and `pound-price.ts` finds a price in pounds, through dollars or bitcoin when there is no direct one. Coins that move in or out are a `transfer_in` or `transfer_out` at their value at that moment. A coin without any price has no value, and it is left out of the total.
