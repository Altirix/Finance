import { useState, type ReactNode } from 'react';
import { Rows } from './Card';

interface LongRowsProps<T> {
  items: readonly T[];
  /** How many are shown before the rest is asked for. */
  limit: number;
  /** One item's row, with its key. */
  children: (item: T) => ReactNode;
}

/** The rows of a list that can be long: the first ones, and a button that shows them all. */
export function LongRows<T>({ items, limit, children }: LongRowsProps<T>) {
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  const more = !all && items.length > limit;
  return (
    <>
      <Rows>{(more ? items.slice(0, limit) : items).map(children)}</Rows>
      {more ? (
        <button type="button" className="button button--ghost" onClick={() => setAll(true)}>
          Show all {items.length}
        </button>
      ) : null}
    </>
  );
}
