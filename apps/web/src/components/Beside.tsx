import { useContext, type ReactNode } from 'react';
import { useWide } from '../app/wide';
import { InPanel, Side } from './HeaderSlot';

/**
 * A part of a screen that moves to the side column on a wide window, and stays where it stands on
 * a phone and in a panel, which have one column. Several keep the order they have in the screen: each holds its place in the column from
 * the start, so render it always and leave it empty (null) while there is nothing to show.
 */
export function Beside({ children }: { children: ReactNode }) {
  const wide = useWide();
  if (useContext(InPanel) || !wide) return children;
  return (
    <Side>
      <div className="app-side__block">{children}</div>
    </Side>
  );
}
