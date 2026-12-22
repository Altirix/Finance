import type { ReactNode } from 'react';
import { useTitleId } from './HeaderSlot';
import { PageHeader } from './PageHeader';
import { Toast, type ToastState } from './Toast';

interface ScreenProps {
  title: string;
  /** The parent that Back leads to. Left out on a tab's own screen. */
  backTo?: string;
  /** A button or link at the end of the header. */
  action?: ReactNode;
  /** From `useToast`, on a screen that shows "saved" and "deleted" messages. */
  toast?: ToastState;
  children: ReactNode;
}

/** The frame of every screen: its header, its name for a screen reader, and its toast. */
export function Screen({ title, backTo, action, toast, children }: ScreenProps) {
  const titleId = useTitleId();
  return (
    <section aria-labelledby={titleId}>
      <PageHeader title={title} backTo={backTo} action={action} />
      {children}
      {toast === undefined ? null : <Toast message={toast.message} onDone={toast.clear} />}
    </section>
  );
}
