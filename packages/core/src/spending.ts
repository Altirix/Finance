import { daysBetween } from './dates';

/*
 * What was spent, by category. Amounts are minor units, above zero into the account.
 * docs/spending.md explains the rules.
 */

/** Stored as text: change the label, never the key. */
const CATEGORY_LABELS = {
  home: 'Home',
  bills: 'Bills',
  groceries: 'Groceries',
  eating_out: 'Eating out',
  transport: 'Transport',
  shopping: 'Shopping',
  leisure: 'Leisure',
  holidays: 'Holidays',
  health: 'Health and beauty',
  family: 'Family and pets',
  giving: 'Gifts and charity',
  cash: 'Cash',
  other: 'Other',
  income: 'Income',
  transfer: 'Savings and transfers',
} as const;
export type SpendingCategory = keyof typeof CATEGORY_LABELS;
export const SPENDING_CATEGORIES = Object.keys(CATEGORY_LABELS) as [
  SpendingCategory,
  ...SpendingCategory[],
];

/** Null: nothing says what it was for. */
export const spendingCategoryLabel = (category: SpendingCategory | null): string =>
  category === null ? 'Not sorted' : CATEGORY_LABELS[category];

/** What gave a payment its category: the person, a rule, the other side of a move, or the bank. */
export const SORTED_BY = ['you', 'rule', 'pair', 'bank'] as const;
export type SortedBy = (typeof SORTED_BY)[number];

export interface BankPayment {
  id: string;
  accountId: string;
  date: string;
  amount: number;
  payee: string;
  /** The rest of what the bank says, such as a reference. */
  detail: string | null;
  /** What the person picked for this payment alone. */
  chosen: SpendingCategory | null;
  bankCategory: SpendingCategory | null;
}

export interface CategoryRule {
  /** Matches a payment with this text in its payee or detail, in capitals or not. */
  text: string;
  category: SpendingCategory;
}

export type SortedPayment<P extends BankPayment = BankPayment> = P & {
  category: SpendingCategory | null;
  sortedBy: SortedBy | null;
};

/** Text as it is compared: banks change the capitals and the spaces of a name. */
export const plainText = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase();

/** True when a payment's payee or detail has `text` in it. */
export const namesText = (payment: Pick<BankPayment, 'payee' | 'detail'>, text: string): boolean =>
  [payment.payee, payment.detail ?? ''].some((t) => plainText(t).includes(plainText(text)));

/** A move can take this long to arrive, over a weekend. */
export const PAIR_DAYS = 3;

/** The payments that are a move between two of the accounts: out of one, the same into another. */
function pairedIds(payments: readonly BankPayment[]): Set<string> {
  const paired = new Set<string>();
  const arrivals = new Map<number, BankPayment[]>();
  for (const p of payments) {
    if (p.amount > 0) arrivals.set(p.amount, [...(arrivals.get(p.amount) ?? []), p]);
  }
  for (const out of payments) {
    if (out.amount >= 0) continue;
    const [closest] = (arrivals.get(-out.amount) ?? [])
      .filter(
        (into) =>
          into.accountId !== out.accountId &&
          !paired.has(into.id) &&
          Math.abs(daysBetween(out.date, into.date)) <= PAIR_DAYS,
      )
      .sort(
        (a, b) => Math.abs(daysBetween(out.date, a.date)) - Math.abs(daysBetween(out.date, b.date)),
      );
    if (closest === undefined) continue;
    paired.add(out.id);
    paired.add(closest.id);
  }
  return paired;
}

/**
 * Gives each payment its category. The person's own choice wins, then the rule with the longest
 * text that matches, then a move between two accounts, then what the bank calls it. Rules are not
 * stored with the payments, so a new one also sorts what is already here.
 */
export function sortPayments<P extends BankPayment>(
  payments: readonly P[],
  rules: readonly CategoryRule[],
): SortedPayment<P>[] {
  const longestFirst = [...rules].sort((a, b) => b.text.length - a.text.length);
  const paired = pairedIds(payments);
  return payments.map((p) => {
    if (p.chosen !== null) return { ...p, category: p.chosen, sortedBy: 'you' };
    const rule = longestFirst.find((r) => namesText(p, r.text));
    if (rule !== undefined) return { ...p, category: rule.category, sortedBy: 'rule' };
    if (paired.has(p.id)) return { ...p, category: 'transfer', sortedBy: 'pair' };
    if (p.bankCategory !== null) return { ...p, category: p.bankCategory, sortedBy: 'bank' };
    return { ...p, category: p.amount > 0 ? 'income' : null, sortedBy: null };
  });
}

export interface SpendingSummary {
  /** Above zero: what went out, less refunds. Without income and transfers. */
  spent: number;
  income: number;
  /** The most first. Below zero when more was refunded than spent. */
  categories: { category: SpendingCategory | null; amount: number; count: number }[];
}

export function summarizeSpending(payments: readonly SortedPayment[]): SpendingSummary {
  const totals = new Map<SpendingCategory | null, { amount: number; count: number }>();
  let income = 0;
  for (const { category, amount } of payments) {
    if (category === 'income') income += amount;
    if (category === 'income' || category === 'transfer') continue;
    const total = totals.get(category) ?? { amount: 0, count: 0 };
    totals.set(category, { amount: total.amount - amount, count: total.count + 1 });
  }
  const categories = [...totals]
    .map(([category, total]) => ({ category, ...total }))
    .sort((a, b) => b.amount - a.amount);
  return { spent: categories.reduce((sum, c) => sum + c.amount, 0), income, categories };
}
