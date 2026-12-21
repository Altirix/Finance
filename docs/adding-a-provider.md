# Adding a provider

A provider turns what a service or a file says into `AccountData`, and [`record.ts`](../apps/api/src/db/record.ts) stores it. A provider never touches the database. The types are in [`apps/api/src/providers/types.ts`](../apps/api/src/providers/types.ts).

There are two kinds:

- A **`Connector`** reads accounts over the internet with a key. One connection can return several accounts.
- A **`FileReader`** reads one kind of CSV file you exported. It is found by the file's columns, so a provider with two exports has two readers.

## Steps

1. If it is new, add the provider to `INSTITUTIONS` in `packages/core/src/accounts.ts`, with the account type it is mostly used for.
2. Write the connector or reader in `apps/api/src/providers/<id>.ts`.
3. Add it to the list in `apps/api/src/providers/registry.ts`.
4. Test it with made-up answers or files. This repository is public, so never commit a real export, balance or key, not even an old one. Example files go in `apps/api/test/fixtures`. `cells.ts` reads UK dates and amounts, and makes refs.

## What to get right

- **References.** `ref` on an order or a cash flow must be the provider's own id, the same each time and the same from its API and its file. That is how a second read adds nothing twice. If a file has no ids, build one from the parts that never change, and count rows that are the same in every part.
- **Instruments.** Give the ISIN whenever there is one: the same fund at two providers is then one instrument.
- **Pence.** Divide a price in GBX by 100 and say GBP.
- **Account currency.** Totals are in the account's currency. `record.ts` refuses data in another one.
- **Leave out what is not covered.** An empty `holdings` list means that nothing is held. No `holdings` at all means that the source does not say, and the stored list stays.
- **One line per instrument.** Add up lots of the same fund before returning them.
- **Use `context.fetch` and `context.signal`,** not the global `fetch`, so tests can answer and a stuck read can be stopped.

- **Rows you do not know.** A file reader puts them in `skipped`, and the person sees them before importing. Never guess what a payment was.
- **Holdings from files.** Return the orders; the app works out what is held (docs/data-model.md, "Accounts kept from files").

## When it fails

- A connector throws `ConnectorError` with one of `key_refused`, `busy`, `unreachable` or `unexpected`. The message is logged, so it must hold no key and nothing from the answer.
- A file reader throws `FileProblem`. The person reads the message, so say what is wrong and on which line.

Ask for read-only keys. The app never trades or moves money.
