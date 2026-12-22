import { useId, type ReactNode } from 'react';
import { BottomSheet } from './BottomSheet';
import { useModal } from './useModal';

interface SheetProps {
  title: ReactNode;
  /** A save runs: nothing closes the sheet. */
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}

/**
 * A sheet with a title and ×, for a short form or some detail of the screen behind it. A step that
 * asks "are you sure" is a `ConfirmSheet`.
 */
export function Sheet({ title, busy = false, onClose, children }: SheetProps) {
  const titleId = useId();
  const modal = useModal(onClose, busy);
  return (
    <BottomSheet
      modal={modal}
      titleId={titleId}
      title={title}
      closeLabel="Close"
      busy={busy}
      onClose={onClose}
    >
      {children}
    </BottomSheet>
  );
}
