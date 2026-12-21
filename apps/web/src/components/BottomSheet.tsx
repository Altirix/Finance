import type { ReactNode, Ref } from 'react';
import { createPortal } from 'react-dom';
import { CloseIcon } from './icons';
import type { ModalFocus } from './useModal';
import '../styles/sheet.css';

interface BottomSheetProps {
  /** From `useModal`: the dialog's ref and keys. */
  modal: Pick<ModalFocus<HTMLElement>, 'rootRef' | 'onKeyDown'>;
  /**
   * `filter` is a short sheet with a form; `confirm` asks before a step that cannot be undone.
   */
  look?: 'filter' | 'confirm';
  /** `alertdialog` for a sheet that confirms a delete or an overpayment. */
  role?: 'dialog' | 'alertdialog';
  titleId: string;
  title: ReactNode;
  describedBy?: string;
  closeLabel: string;
  closeRef?: Ref<HTMLButtonElement>;
  /** Classes after the look's own class. */
  className?: string;
  /** A save runs: neither the backdrop nor the × closes the sheet. */
  busy?: boolean;
  /** False when the caller already renders the sheet in a portal or inside the page. */
  portal?: boolean;
  onClose: () => void;
  children: ReactNode;
}

/** Class names of each look. */
function classesOf(look: 'filter' | 'confirm') {
  return look === 'filter'
    ? { backdrop: 'sheet-backdrop', sheet: 'sheet', close: 'sheet__close' }
    : {
        backdrop: 'sheet-backdrop sheet-backdrop--tall',
        sheet: 'sheet sheet--tall sheet--fit sheet--confirm',
        close: 'icon-button',
      };
}

/**
 * A modal bottom sheet: the backdrop, the handle, the title and ×, then the content.
 */
export function BottomSheet(props: BottomSheetProps) {
  const look = props.look ?? 'filter';
  const c = classesOf(look);
  const busy = props.busy === true;
  const sheet = (
    <div
      className={c.backdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) props.onClose();
      }}
    >
      <div
        ref={props.modal.rootRef}
        role={props.role ?? 'dialog'}
        aria-modal="true"
        aria-labelledby={props.titleId}
        aria-describedby={props.describedBy}
        className={props.className === undefined ? c.sheet : `${c.sheet} ${props.className}`}
        onKeyDown={props.modal.onKeyDown}
      >
        <span className="sheet__grab" aria-hidden="true" />
        <div className="sheet__head">
          <h2 id={props.titleId} className="sheet__title">
            {props.title}
          </h2>
          <button
            ref={props.closeRef}
            type="button"
            className={c.close}
            aria-label={props.closeLabel}
            disabled={busy}
            onClick={props.onClose}
          >
            <CloseIcon className="icon" />
          </button>
        </div>
        {props.children}
      </div>
    </div>
  );
  return props.portal === false ? sheet : createPortal(sheet, document.body);
}
