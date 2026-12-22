import { addDecimals } from '@finance/core';
import { instrumentKey } from './instrument-key';
import type { ProviderHolding } from './types';

const plus = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);

/** One line for each instrument: adds up the same fund or coin held in several places. */
export function mergeHoldings(
  source: string,
  items: readonly ProviderHolding[],
): ProviderHolding[] {
  const merged = new Map<string, ProviderHolding>();
  for (const item of items) {
    const key = instrumentKey(source, item.instrument);
    const other = merged.get(key);
    merged.set(
      key,
      other === undefined
        ? item
        : {
            instrument: other.instrument,
            quantity: addDecimals([other.quantity, item.quantity]),
            cost: plus(other.cost, item.cost),
            value: plus(other.value, item.value),
          },
    );
  }
  return [...merged.values()];
}
