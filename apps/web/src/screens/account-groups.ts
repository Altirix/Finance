import {
  ACCOUNT_GROUPS,
  accountGroupOf,
  accountTypeLabel,
  holdsMoney,
  HOME_CURRENCY,
  institutionName,
  isDebt,
  money,
  sharesOf,
  sum,
  type Account,
  type AccountGroup,
  type AccountType,
} from '@finance/core';
import { formatAmount } from '../components/money';
import type { SharePart } from '../components/ShareBar';

/* The accounts by kind and what they add up to, for Overview and Accounts. */

export const GROUP_NAMES: Record<AccountGroup, string> = {
  isas: 'ISAs',
  pensions: 'Pensions',
  investments: 'Investments',
  crypto: 'Crypto',
  cash: 'Cash',
  property: 'Property',
  debts: 'Debts',
};

/** Where it is, or what it is when nobody holds it: a home, a debt. */
export const placeOf = ({ institution, type }: Pick<Account, 'institution' | 'type'>): string =>
  holdsMoney(type) ? institutionName(institution) : accountTypeLabel(type);

/** "Trading 212 · Cash ISA", or "Mortgage". */
export const accountSub = (account: Pick<Account, 'institution' | 'type'>): string =>
  holdsMoney(account.type)
    ? `${placeOf(account)} · ${accountTypeLabel(account.type)}`
    : placeOf(account);

/**
 * A debt is stored below zero, and typed and shown on its own screens as the amount owed. Turns
 * one into the other, both ways.
 */
export const ownAmount = (type: AccountType, amount: number): number =>
  isDebt(type) ? 0 - amount : amount;

export const valueWord = (type: AccountType): string => (isDebt(type) ? 'You owe' : 'Value');

/** The types under their group's name, for a dropdown. */
export const typeGroups = (types: readonly AccountType[]) =>
  ACCOUNT_GROUPS.map((group) => ({
    label: GROUP_NAMES[group],
    options: types.filter((type) => accountGroupOf(type) === group),
  })).filter(({ options }) => options.length > 0);

/** In the home currency only. */
export const totalOf = (accounts: readonly Account[]) =>
  sum(
    accounts.flatMap((a) =>
      a.latest === null || a.currency !== HOME_CURRENCY
        ? []
        : [money(a.latest.amount, HOME_CURRENCY)],
    ),
    HOME_CURRENCY,
  ).amount;

/** Each account's percentage of the total, by id. Empty while there is nothing to compare. */
export function accountShares(accounts: readonly Account[]): ReadonlyMap<string, number> {
  const counted = accounts.filter((a) => a.currency === HOME_CURRENCY);
  const shares = sharesOf(counted.map((a) => a.latest?.amount ?? 0));
  const found = counted.flatMap((a, i) => {
    const share = shares[i] ?? null;
    return share === null ? [] : [[a.id, share] as const];
  });
  return new Map(found.length > 1 ? found : []);
}

/** The groups as parts of the total. A group's percentage is the sum of its accounts'. */
export function groupParts(
  accounts: readonly Account[],
  shares: ReadonlyMap<string, number>,
): SharePart[] {
  return ACCOUNT_GROUPS.flatMap((group) => {
    const members = accounts.filter((a) => accountGroupOf(a.type) === group && shares.has(a.id));
    if (members.length === 0) return [];
    const amount = totalOf(members);
    return {
      id: group,
      name: GROUP_NAMES[group],
      amount,
      share: members.reduce((total, a) => total + (shares.get(a.id) ?? 0), 0),
      amountText: formatAmount(amount, HOME_CURRENCY),
      color: `var(--color-group-${group})`,
    };
  });
}
