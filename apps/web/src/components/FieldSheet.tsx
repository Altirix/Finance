import type { ReactNode } from 'react';
import { problemText } from '../api/client';
import { Card, Rows } from './Card';
import { AmountRow, FieldProblems, problemsOf } from './FieldRow';
import { SaveRow } from './SaveRow';
import { Sheet } from './Sheet';
import { useSubmit } from './useSubmit';

/** From `useEditing`. */
export interface SheetProps {
  onClose: () => void;
  onDone: (message: string) => void;
}

export interface SheetField {
  id: string;
  label: string;
  sub?: string;
  unit: string;
  placeholder?: string;
  value: string;
  error: string | null;
  onChange: (text: string) => void;
}

interface FieldSheetProps extends SheetProps {
  title: string;
  heading: string;
  fields: readonly SheetField[];
  /** What is wrong with the fields together, once each one is right. */
  problem?: string | null;
  /** Stores what was typed. Called only when nothing is wrong. */
  save: () => Promise<unknown>;
  /** Takes back what was typed before; null when there is nothing to take back. */
  clear: { words: string; run: () => Promise<unknown> } | null;
  /** Reads again what follows from the change. */
  changed: () => Promise<unknown>;
  /** What to say once it is stored. */
  saved: string;
  /** Help under the fields. */
  children: ReactNode;
}

/** A few figures typed in a sheet, which can be taken back too. */
export function FieldSheet(props: FieldSheetProps) {
  const { fields, problem = null, clear } = props;
  const finish = async (change: Promise<unknown>) => {
    await change;
    await props.changed();
    props.onDone(props.saved);
  };
  const form = useSubmit(problemText, () => {
    const wrong = fields.find((f) => f.error !== null) ?? (problem === null ? null : fields[0]);
    return wrong == null ? () => finish(props.save()) : wrong.id;
  });
  const shown = fields.map((f) => ({ ...f, error: form.attempted ? f.error : null }));
  const problems = problemsOf(shown);
  if (form.attempted && problem !== null && fields.every((f) => f.error === null)) {
    problems.push({ id: 'fields', error: problem });
  }
  return (
    <Sheet title={props.title} busy={form.busy} onClose={props.onClose}>
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        <Card id="sheet-fields" title={props.heading}>
          <Rows>
            {shown.map((field) => (
              <AmountRow key={field.id} {...field} />
            ))}
          </Rows>
        </Card>
        <FieldProblems problems={problems} />
        <p className="text-meta">{props.children}</p>
        <SaveRow form={form} />
        {clear === null ? null : (
          <button
            type="button"
            className="button button--block button--secondary"
            disabled={form.busy}
            onClick={() => form.run(() => finish(clear.run()))}
          >
            {clear.words}
          </button>
        )}
      </form>
    </Sheet>
  );
}
