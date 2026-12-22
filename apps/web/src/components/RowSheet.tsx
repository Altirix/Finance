import { useState, type ReactNode } from 'react';
import { Row } from './Card';
import { Sheet } from './Sheet';

interface RowSheetProps {
  /** The row's name, and the sheet's. */
  label: string;
  sub?: ReactNode;
  value?: ReactNode;
  /** What the sheet shows. Given `close` when a press in it leads on to another sheet. */
  children: ReactNode | ((close: () => void) => ReactNode);
}

/** A row that opens what most visits do not need in a sheet: a long list, or details. */
export function RowSheet({ label, sub, value, children }: RowSheetProps) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <Row label={label} sub={sub} value={value} onClick={() => setOpen(true)} />
      {open ? (
        <Sheet title={label} onClose={close}>
          <div className="stack">{typeof children === 'function' ? children(close) : children}</div>
        </Sheet>
      ) : null}
    </>
  );
}
