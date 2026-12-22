import { useState, type ReactNode } from 'react';
import { PlainRows, Row } from './Card';
import { Sheet } from './Sheet';

/**
 * The last row of a screen: how its figures are worked out and what they leave out, as paragraphs
 * in a sheet. Something that the person has to act on is a `Notice` on the page instead.
 */
export function About({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <PlainRows>
        <Row label="About these figures" onClick={() => setOpen(true)} />
      </PlainRows>
      {open ? (
        <Sheet title="About these figures" onClose={() => setOpen(false)}>
          <div className="stack">{children}</div>
        </Sheet>
      ) : null}
    </>
  );
}
