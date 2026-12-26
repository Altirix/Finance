# Shared parts

What screens are built from. Look here before you write markup: `pnpm lint` refuses a screen that copies the inside of a part. A part that you add or change gets its line here. The files are in [apps/web/src/components](../../apps/web/src/components); each says in its comments what its props do.

## A screen

| Need                                                          | Part                                                                                                                     |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| The frame: header, Back, action, toast                        | `Screen`, with `useToast` for "saved" messages                                                                           |
| Data from the API: loading, failed, there                     | `Loaded` with a query of `api/queries.ts`; `LoadProblem` alone; `Skeleton` while several parts wait to be drawn together |
| Facts and actions beside a wide page                          | `Beside`                                                                                                                 |
| The big amount at the top, with the eye that hides amounts    | `AmountHero` with `Money`                                                                                                |
| Value over time, with what it is compared with or three bands | `HistoryChart`                                                                                                           |
| The main buttons                                              | `MainActions`                                                                                                            |
| Nothing to show yet                                           | `EmptyState`; inside a card, the class `empty-line`                                                                      |
| Something to know, or that went wrong                         | `Notice`                                                                                                                 |
| A short form or detail over the page                          | `Sheet`                                                                                                                  |
| A short form: values to type, options to pick, some folded    | `FieldSheet`, `choice`                                                                                                   |
| Which row is open in a `Sheet`, and the toast after it        | `useEditing`                                                                                                             |
| "Are you sure?"                                               | `ConfirmSheet`                                                                                                           |
| What the whole screen shows: a month, an account, an index    | `Picker` in `Pickers`, first on the screen                                                                               |
| The tax year to show, and the tax band                        | `TaxYearPicker`, `TaxBandPicker` in `Pickers`; `taxYearDays` for its first and last day                                  |
| What most visits do not need: a long list, or details         | `RowSheet`, a row that opens it in a sheet                                                                               |
| Text that names web addresses, as links                       | `LinkedText`                                                                                                             |
| How the figures are worked out, and what they leave out       | `About`, last on the screen; what the person must act on is a `Notice`                                                   |
| Tax bands, allowances and estimated tax                       | `TaxParts`: `pounds`, `TaxText`, `OtherCurrency`, and `LimitRow` for what is left                                        |

## Card or list

Ask whether it is one thing or several things of one kind, as in Balance.

- **One thing is a `Card`:** something you fill in, one record and its facts, or a chart.
- **Several things of one kind are a `List`:** plain rows with no box, each led by its icon or tile. `PlainRows` is the same with no name, and `RowGroup` holds rows that go somewhere. Rows with nothing to lead them, such as bare numbers, stay in a `Card`.
- **A button never looks like a card.** An action on its own is a pill button or a plain row.

## Rows

`Row` is the one row: an icon if it leads somewhere of its own kind, the label, a second line, and a value on the right. **An arrow means that it opens something.** A row with no arrow only shows, or does its work in place (`here`), such as a download.

| Need                                             | Part                                                                |
| ------------------------------------------------ | ------------------------------------------------------------------- |
| Says something                                   | `Row` with `value`: `formatAmount`, `pounds`, or a word             |
| Opens another page                               | `Row` with `to`                                                     |
| Opens a sheet                                    | `Row` with `onClick`                                                |
| Does something at once                           | `Row` with `onClick` and `here`; `danger` when it removes something |
| Value, change and share at the end of a row      | `RowFigures`, as the `value` of a `Row`                             |
| More rows than fit                               | `LongRows`: the first ones, then "Show all"                         |
| How much of a limit is used, or how rows compare | `Row` with `meter`; `Meter` alone above the rows of one card        |

## Forms

`useSubmit` runs the save and `useTask` any other step. Neither can run twice at once.

| Need                                | Part                                                           |
| ----------------------------------- | -------------------------------------------------------------- |
| The one big amount                  | `AmountInput`                                                  |
| A smaller amount, a day, or text    | `AmountRow`, `DateRow` (`ahead` for a day to come), `FieldRow` |
| A choice                            | `SelectRow`; a few short ones in view, `Segments`              |
| Files                               | `FileRow`                                                      |
| What is wrong with the typed values | `FieldProblems` with `problemsOf`, under the card              |
| The end of the form                 | `SaveBar` on a screen, `SaveRow` in a sheet                    |
| Take away what the sheet changes    | `RemoveButton`, under `SaveRow`                                |

## Words and figures

- `money.ts`: every amount, change and percentage; `formatShare` for a small share such as a fee. `dates.ts`: every day, month and time.
- `formatQuantity` in `money.ts`: units held or traded. Amounts and quantities that do not go through `money.ts` stay in view when the owner hides amounts (`hidden-amounts.ts`).
- `words.ts`: `plural` ("1 account", "2 accounts") and `listNames` ("A, B and C").
