# Connections, files and prices

How accounts are read from providers and files, and where prices and fund lists come from. To add a provider to the code, read [adding-a-provider.md](adding-a-provider.md).

## Add an account

Accounts, Add account asks who holds the account, and goes on to the screen that imports it: the connection form, or the file import for AJ Bell, InvestEngine and Freetrade. It asks for a value only when Finance cannot read that provider, or when you pick "Type it in" under Value.

## Connect a provider

The server needs a `CREDENTIALS_KEY` first: see [hosting.md](hosting.md#the-key-for-connections).

Open More, Connections. The page says how to make a view-only key at each provider. Connected accounts are read every day, and when you press the refresh button beside the total. Finance refuses a Kraken, Binance, Coinbase, Bitpanda or Starling key that can trade or move money. Trading 212, Alpaca, eToro, Monzo, Wise and most of the other crypto exchanges do not tell what a key can do, so allow only reading there.

- Accounts are read at 23:30 London time, so a day's value includes that day's payments. The API server has to be running then; if it was off, it reads when it starts, and goes on with a history that a restart cut off. "Update now" reads at any time.
- The first read of a long history takes up to an hour, because the providers limit how fast it goes.
- The server must reach the providers you connect: `live.trading212.com`, `api.snaptrade.com`, `ndcdyn.interactivebrokers.com`, `public-api.etoro.com`, `api.alpaca.markets`, `api.tastyworks.com`, `api.kraken.com`, `api.binance.com`, `api.starlingbank.com`, `api.monzo.com`, `api.enablebanking.com`, `lunchflow.app` and `api.wise.com`. Those with accounts in dollars also need Kraken's public prices, to turn dollars into pounds.
- **Other crypto exchanges:** Revolut X, Bitstamp, OKX, Bybit, Crypto.com Exchange, Blockchain.com Exchange, Bitvavo, Bitfinex, Gate, Bitget, MEXC, CoinMate and Poloniex are read through [ccxt](https://docs.ccxt.com), at the exchange's own API address. Coins in earn products, loans and futures are not counted.
- **Coinbase and Bitpanda** are read at `api.coinbase.com` and `api.public.bitpanda.com`. A Bitpanda key lasts a year at most, so replace it before then.
- **Wallets:** bitcoin addresses are looked up at `blockstream.info`, and an Ethereum address at `api.blockscout.com` with a free key. Both companies see which addresses you ask for. An Ethereum wallet counts ether and nine well-known tokens on Ethereum itself, no other network.
- Monzo and Enable Banking (Barclays, HSBC, NatWest, RBS, Coutts) have no key to paste. You register an app there, and sign in at the bank. The bank asks you to sign in again after some months.
- **Trading 212:** the ISA and the Invest account each need their own key, and so their own connection: open the connection you have and press "Add another account". The card belongs to the Invest account, and what it paid shows in Spending. Finance reads that from a report that it asks Trading 212 for, so the app shows a notification for each one: one a day once you use the card. The server must also reach the address of that report, which is at another company. Trading 212 does not give the balance of the card's spending pot: compare the account's value with the app, and add the pot as an account with a typed value if it is missing.
- eToro does not list deposits. Add what you paid in and took out by hand, or it counts as growth.
- AJ Bell, Robinhood and many other brokers have no key of their own. Choose SnapTrade as the provider. You sign in to the brokers at SnapTrade, a company that then sees your holdings and transactions, and give Finance a SnapTrade key. When a broker asks you to sign in again, do it at [dashboard.snaptrade.com](https://dashboard.snaptrade.com).

Most connections follow the provider's documents and are tested with made-up answers only. The app says so on the form when nobody has tried one on a real account yet: compare the value and the payments with what the provider shows.

## Import files

Open an account at AJ Bell, InvestEngine or Freetrade, or a connected one at Robinhood, and choose Import files. You see what the files hold before anything is stored. Files may overlap, and importing one again adds nothing twice.

- **AJ Bell:** from the history page, the transaction history and the cash statement, both as CSV and for the same dates.
- **InvestEngine:** Reports, Trading statement, one portfolio, CSV. It has no payments in, fees or cash, so the account's value is its investments only.
- **Freetrade:** the activity feed with all activity, as CSV, one for each account. It has no cash balance either.
- **Robinhood:** Account, Reports and statements, Reports, Generate new report: the account activity report, as CSV, from the day you joined. It only fills in what the connection [leaves out](#missing-history), so connect Robinhood first. It [can take a day](https://robinhood.com/us/en/support/articles/reports-and-statements/). Robinhood's UK help speaks of monthly PDF statements only, which Finance cannot read: if you do not see the report, ask Robinhood for it. Dollars become pounds at the rate of the European Central Bank for each day, so the server must reach `data-api.ecb.europa.eu`. Options, shares moved in from another broker and shares you were given are listed as left out. Robinhood does not describe the file, and it is tested with made-up rows only.

If SnapTrade reads your AJ Bell account, you need files only for [what it leaves out](#missing-history). If it stops working, add a new AJ Bell account, import the files there and delete the old one.

Start with the oldest orders: what an account holds is worked out from all its orders.

## Missing history

A broker's connection can start years after you did. When something is missing, the account says so, Overview has a [reminder](reminders.md), and both lead to Import files, which lists it:

- **Units** that are held, sold or merged, with no order that brought them in, or that are gone with no sale. It names the day it must have happened before, when the orders tell.
- **Payments**, when something was bought more than 7 days before the first one. InvestEngine is left out, because its files have none, and Robinhood, because Finance does not know every name it gives them.
- **The cost** of a holding that no order explains, such as one from a merger whose first half is missing.

Finance asks only for AJ Bell, InvestEngine, Freetrade and Robinhood accounts, because it can read no other provider's files, and only once a connection has read its whole history.

Choose files for all the dates you can get. What the connection gave already is not added again ([the rules](data-model.md#files-beside-a-connection)). Before the import you see which holding each new name in the files stands for: correct it if it is wrong, because joining two names cannot be undone. You also see what is still missing after it.

If you have no files for it, press "Stop reminding me" on Import files. The reminder comes back when something else is missing.

The rules are in [`gaps.ts`](../packages/core/src/gaps.ts).

## Prices for accounts kept from files

Files say what you hold, not what it is worth today. Prices come from [EODHD](https://eodhd.com/pricing). Its free plan allows 20 requests a day with a year of history, and the app needs about one a day for each holding. Make a free account there, set `EODHD_API_KEY`, and restart the API.

InvestEngine and Freetrade holdings are found by their ISIN. AJ Bell files give a name only, so choose the price of each holding once, under Prices on the account. For a fund, search for the ISIN on its factsheet: AJ Bell and the price service often write the name differently.

UK funds are priced too. EODHD lists them by ISIN under the exchange code `EUFUND`, and [its free plan](https://eodhd.com/financial-apis/api-for-historical-data-and-volumes) serves any ticker. This follows its documents; nobody has tried it with a real key yet. The account gets a daily value only when everything in it has a price. If the service has none for a fund, Prices says so, and you can type the account's value in. A holding that the plan refuses is asked for again the next day, and the others get their prices meanwhile.

## Past values of connected accounts

A connected account starts its chart with what it was worth before you connected it, up to a year back. That needs an `EODHD_API_KEY` too, and orders from the provider. Each holding is asked for once, with two requests, so an account with many holdings can take a few days on the free plan. After that the provider values the account and no prices are needed.

SnapTrade gives no ISIN, so a holding is looked for by its symbol. The price has to fit the value that the broker gives, or it is not used. The account names what it has no price for: choose that under Prices on the account. Coins have no price here unless you choose one.

## Prices of an index

How it grew compares your investments with the same payments in an index fund. Its prices need the same `EODHD_API_KEY`, and one request a day. The first read gives one year; the app keeps every price, so the comparison grows longer from there.

## What is inside your funds

The Overlap page under Holdings shows the companies, countries and sectors inside your funds. The lists come once a week from the public sites of iShares and Vanguard UK, with no key, so the server must reach `www.blackrock.com` and `www.vanguard.co.uk`. iShares may refuse a server at a hosting company; its funds then stay without a list. For a pension or another manager's fund, choose the fund most like it on the page.
