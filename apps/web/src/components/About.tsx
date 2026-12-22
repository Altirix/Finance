import type { ReactNode } from 'react';
import { PlainRows } from './Card';
import { RowSheet } from './RowSheet';

/**
 * The last row of a screen: how its figures are worked out and what they leave out, as paragraphs
 * in a sheet. Something that the person has to act on is a `Notice` on the page instead.
 */
export function About({ children }: { children: ReactNode }) {
  return (
    <PlainRows>
      <RowSheet label="About these figures">{children}</RowSheet>
    </PlainRows>
  );
}
