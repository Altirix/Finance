/** "1 account", "1,200 accounts". `many` is for a word that takes more than an s. */
export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count.toLocaleString('en-GB')} ${count === 1 ? one : many}`;

const NAMES = new Intl.ListFormat('en-GB', { type: 'conjunction' });

/** "Stocks ISA, Pension and Savings" */
export const listNames = (names: readonly string[]): string => NAMES.format(names);
