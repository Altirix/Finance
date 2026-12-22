import {
  ACCOUNT_GROUPS,
  accountGroupOf,
  HOME_CURRENCY,
  money,
  sharesOf,
  sum,
  type Account,
  type AccountGroup,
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
};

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
