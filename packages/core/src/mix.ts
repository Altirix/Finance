import type { MixAnswer } from './api/index';
import { sharesOf } from './shares';

/*
 * The mix of what is owned, beside the mix the person wants. docs/target-mix.md explains the rules
 * with an example.
 */

const MIX_NAMES = { shares: 'Shares', bonds: 'Bonds', cash: 'Cash', crypto: 'Crypto' } as const;
export type MixPart = keyof typeof MIX_NAMES;
export const MIX_PARTS = Object.keys(MIX_NAMES) as [MixPart, ...MixPart[]];
export const mixPartName = (part: MixPart): string => MIX_NAMES[part];

export interface MixRow {
  part: MixPart;
  amount: number;
  /** Whole percent of everything sorted; null when there is none of it. */
  share: number | null;
  /** Whole percent; null when no target is set. */
  target: number | null;
  /** What it takes to reach the target: above zero to add, below zero is too much. */
  gap: number;
}

/** A gap of less than this part of the whole is on target: prices move that much in a day. */
const ON_TARGET = 0.01;

export interface Mix {
  total: number;
  /** Only what is owned or wanted. */
  rows: MixRow[];
  /** What is furthest below its target. Null: nothing is, or there is no target. */
  next: MixRow | null;
}

export function mixOf({ amounts, target }: Pick<MixAnswer, 'amounts' | 'target'>): Mix {
  const total = MIX_PARTS.reduce((sum, part) => sum + amounts[part], 0);
  const shares = sharesOf(MIX_PARTS.map((part) => amounts[part]));
  const rows = MIX_PARTS.map((part, i): MixRow => {
    const amount = amounts[part];
    const wanted = target?.[part] ?? null;
    const gap = wanted === null ? 0 : Math.round((total * wanted) / 100) - amount;
    const near = Math.abs(gap) < total * ON_TARGET;
    return { part, amount, share: shares[i] ?? null, target: wanted, gap: near ? 0 : gap };
  }).filter((row) => row.amount > 0 || (row.target ?? 0) > 0);
  const [most] = [...rows].sort((a, b) => b.gap - a.gap);
  return { total, rows, next: most !== undefined && most.gap > 0 ? most : null };
}
