import type { ReactNode } from 'react';
import '../styles/row-figures.css';

interface RowFiguresProps {
  value: ReactNode;
  /** The gain or loss under the value; nothing when there is none. */
  change?: ReactNode;
  /** The last line, such as the share of the whole. */
  note?: ReactNode;
}

/**
 * The figures at the end of a list row: under each other on a phone, in columns on a window with
 * room for them, where the same figure of each row lines up.
 */
export function RowFigures({ value, change, note }: RowFiguresProps) {
  return (
    <span className="row-figures">
      <span className="text-amount row-figures__value">{value}</span>
      {change === undefined ? null : (
        <span className="text-meta row-figures__change">{change}</span>
      )}
      {note === undefined ? null : <span className="text-meta row-figures__note">{note}</span>}
    </span>
  );
}
