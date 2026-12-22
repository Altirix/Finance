import type { SpendingCategory } from '@finance/core';
import { ownEntry } from '@finance/core';

/*
 * What banks call a payment, as one of our categories. A word that is not here says nothing: the
 * payment is then not sorted, and the person sees it.
 */

/** The words of Starling and Monzo, which share most of them. */
const WORDS: Readonly<Record<string, SpendingCategory>> = {
  home: 'home',
  rent: 'home',
  mortgage: 'home',
  maintenance: 'home',
  repairs_and_maintenance: 'home',
  garden: 'home',
  diy: 'home',
  bills: 'bills',
  bills_and_services: 'bills',
  phone_and_internet: 'bills',
  insurance: 'bills',
  groceries: 'groceries',
  eating_out: 'eating_out',
  food_and_drink: 'eating_out',
  takeaway: 'eating_out',
  coffee: 'eating_out',
  coffee_establishment: 'eating_out',
  drink: 'eating_out',
  drinks: 'eating_out',
  transport: 'transport',
  public_transport: 'transport',
  taxi: 'transport',
  taxis: 'transport',
  fuel: 'transport',
  bike: 'transport',
  vehicles: 'transport',
  shopping: 'shopping',
  fashion: 'shopping',
  entertainment: 'leisure',
  lifestyle: 'leisure',
  hobby: 'leisure',
  gambling: 'leisure',
  holidays: 'holidays',
  travel: 'holidays',
  medical: 'health',
  pharmacy: 'health',
  personal_care: 'health',
  exercise: 'health',
  family: 'family',
  children: 'family',
  pets: 'family',
  gifts: 'giving',
  charity: 'giving',
  cash: 'cash',
  expenses: 'other',
  income: 'income',
  saving: 'transfer',
  savings: 'transfer',
  investment: 'transfer',
};

/** Money that goes out is never income, whatever the bank calls it. */
export function categoryOfWord(
  word: string | null | undefined,
  amount: number,
): SpendingCategory | null {
  const category = ownEntry(WORDS, (word ?? '').toLowerCase()) ?? null;
  return category === 'income' && amount < 0 ? null : category;
}

/** The kind of shop, by the code that card payments carry (ISO 18245), first and last included. */
const SHOP_CODES: readonly [first: number, last: number, category: SpendingCategory][] = [
  [3000, 3999, 'holidays'],
  [4111, 4131, 'transport'],
  [4511, 4511, 'holidays'],
  [4722, 4722, 'holidays'],
  [4784, 4789, 'transport'],
  [4812, 4814, 'bills'],
  [4899, 4900, 'bills'],
  [5200, 5261, 'home'],
  [5309, 5399, 'shopping'],
  [5411, 5499, 'groceries'],
  [5541, 5552, 'transport'],
  [5611, 5699, 'shopping'],
  [5712, 5722, 'home'],
  [5732, 5735, 'shopping'],
  [5811, 5814, 'eating_out'],
  [5912, 5912, 'health'],
  [5942, 5949, 'shopping'],
  [5977, 5977, 'health'],
  [5995, 5995, 'family'],
  [6010, 6011, 'cash'],
  [6300, 6300, 'bills'],
  [7011, 7011, 'holidays'],
  [7230, 7230, 'health'],
  [7523, 7523, 'transport'],
  [7832, 7999, 'leisure'],
  [8011, 8099, 'health'],
  [8398, 8398, 'giving'],
];

export function categoryOfShop(code: string | null | undefined): SpendingCategory | null {
  const number = /^\d{4}$/.test(code ?? '') ? Number(code) : 0;
  return SHOP_CODES.find(([first, last]) => number >= first && number <= last)?.[2] ?? null;
}
