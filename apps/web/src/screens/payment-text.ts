import type { Account, Payment, EntryKind } from '@finance/core';

const NAMES: Record<EntryKind, string> = {
  contribution: 'Paid in',
  withdrawal: 'Taken out',
  employer_contribution: 'Employer payment',
  tax_relief: 'Tax relief',
  government_bonus: 'Government bonus',
  transfer_in: 'Transfer in',
  transfer_out: 'Transfer out',
  interest: 'Interest',
};

export const paymentKindName = (kind: EntryKind): string => NAMES[kind];

/** The other side of a transfer: an account here, or the name that was typed. */
export function otherSide({ kind, counterpart, note }: Payment): string | undefined {
  const name = counterpart?.name ?? note;
  if (name === null) return undefined;
  if (kind === 'transfer_in') return `From ${name}`;
  return kind === 'transfer_out' ? `To ${name}` : name;
}

/** Nothing reads this account's value, so the person types it in. */
export const keptByHand = ({ latest }: Account): boolean =>
  latest === null || latest.source === 'manual';
