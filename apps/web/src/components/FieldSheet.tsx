import type { ReactNode } from 'react';
import { problemText } from '../api/client';
import { Card, Rows } from './Card';
import { AmountRow, DateRow, FieldProblems, FieldRow, problemsOf } from './FieldRow';
import { RemoveButton, SaveRow } from './SaveRow';
import { Sheet } from './Sheet';
import { useSubmit } from './useSubmit';

/** From `useEditing`. */
export interface SheetProps {
  onClose: () => void;
  onDone: (message: string) => void;
}

export interface SheetField {
  /** An amount unless said otherwise. `day` is one still to come. */
  kind?: 'text' | 'day';
  id: string;
  label: string;
  sub?: string;
  unit?: string;
  /** The most characters of a text. */
  maxLength?: number;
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
  clear: { words: string; run: () => Promise<unknown>; done?: string } | null;
  /** Reads again what follows from the change. */
  changed: () => Promise<unknown>;
  /** What to say once it is stored. */
  saved: string;
  /** Help under the fields. */
  children: ReactNode;
}

function SheetRow({ kind, maxLength, ...field }: SheetField) {
  if (kind === 'day') return <DateRow {...field} ahead />;
  if (kind === undefined) return <AmountRow {...field} />;
  return (
    <FieldRow
      {...field}
      name={field.id}
      maxLength={maxLength}
      autoComplete="off"
      onChange={(event) => field.onChange(event.target.value)}
    />
  );
}

/** A few values typed in a sheet, which can be taken back too. */
export function FieldSheet(props: FieldSheetProps) {
  const { fields, problem = null, clear } = props;
  const finish = async (change: Promise<unknown>, message = props.saved) => {
    await change;
    await props.changed();
    props.onDone(message);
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
              <SheetRow key={field.id} {...field} />
            ))}
          </Rows>
        </Card>
        <FieldProblems problems={problems} />
        <p className="text-meta">{props.children}</p>
        <SaveRow form={form} />
        {clear === null ? null : (
          <RemoveButton form={form} run={() => finish(clear.run(), clear.done)}>
            {clear.words}
          </RemoveButton>
        )}
      </form>
    </Sheet>
  );
}
