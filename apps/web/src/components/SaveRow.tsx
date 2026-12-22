import type { ReactNode } from 'react';
import { FieldError } from './Notice';
import type { Submit } from './useSubmit';
import '../styles/form-actions.css';

interface RemoveButtonProps {
  /** The form it is in: neither runs while the other does. */
  form: Pick<Submit<string>, 'busy' | 'run'>;
  run: () => Promise<void>;
  children: ReactNode;
}

/** Under the save button of a sheet: takes away what the sheet changes. */
export function RemoveButton({ form, run, children }: RemoveButtonProps) {
  return (
    <button
      type="button"
      className="button button--block button--secondary"
      disabled={form.busy}
      onClick={() => form.run(run)}
    >
      {children}
    </button>
  );
}

interface SaveRowProps {
  /** From `useSubmit` or `useTask`. */
  form: { busy: boolean; problem: string | null };
  /** The button's words. */
  children?: ReactNode;
  /** Its words while the save runs. */
  busyText?: string;
}

function SaveButton({ form, children = 'Save', busyText = 'Saving' }: SaveRowProps) {
  return (
    <button type="submit" className="button button--block" disabled={form.busy}>
      {form.busy ? busyText : children}
    </button>
  );
}

/** The end of a form in a sheet: why a save failed, then the save button. */
export function SaveRow(props: SaveRowProps) {
  return (
    <>
      <FieldError>{props.form.problem}</FieldError>
      <SaveButton {...props} />
    </>
  );
}

/** The end of a form that is a screen: the same, and it stays in view while the form scrolls. */
export function SaveBar(props: SaveRowProps) {
  const { problem } = props.form;
  return (
    <div className="form-actions">
      {problem === null ? null : (
        <p role="alert" className="form-actions__problem">
          {problem}
        </p>
      )}
      <SaveButton {...props} />
    </div>
  );
}
