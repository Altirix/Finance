import { useState, type ReactNode } from 'react';
import { problemText } from '../api/client';
import { Card, PlainRows, Row, Rows, SelectRow } from './Card';
import { AmountRow, DateRow, FieldProblems, FieldRow, problemsOf } from './FieldRow';
import { RemoveButton, SaveRow } from './SaveRow';
import { Sheet } from './Sheet';
import { useSubmit } from './useSubmit';

/** From `useEditing`. */
export interface SheetProps {
  onClose: () => void;
  onDone: (message: string) => void;
}

export interface TypedField {
  /** An amount unless said otherwise. `day` is one still to come, `past` one that has been. */
  kind?: 'text' | 'day' | 'past';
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

interface ChoiceProps<T extends string> {
  id: string;
  label: string;
  sub?: string;
  value: T;
  options: readonly T[];
  /** The words of an option. */
  name: (option: T) => string;
  onChange: (option: T) => void;
  /** Set while what is chosen cannot be saved. */
  error?: string | null;
}

/** Made by `choice`, which knows what kind of option it has. */
interface ChoiceField {
  kind: 'choice';
  id: string;
  label: string;
  error: string | null;
  row: (invalid: boolean) => ReactNode;
}

export type SheetField = TypedField | ChoiceField;

/** A field that picks one of a few options. */
export function choice<T extends string>({ error = null, ...row }: ChoiceProps<T>): ChoiceField {
  return {
    kind: 'choice',
    id: row.id,
    label: row.label,
    error,
    row: (invalid) => <SelectRow {...row} invalid={invalid} />,
  };
}

interface SheetCard {
  title: string;
  fields: readonly SheetField[];
}

interface FieldSheetProps extends SheetProps {
  title: string;
  cards: readonly SheetCard[];
  /** Cards that most people leave as they are, closed under one row until asked for. */
  folded?: { label: string; sub: string; cards: readonly SheetCard[] };
  /** What the fields are about, over them. */
  above?: ReactNode;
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
  children?: ReactNode;
}

function SheetRow({ field, attempted }: { field: SheetField; attempted: boolean }) {
  if (field.kind === 'choice') return field.row(attempted && field.error !== null);
  const { kind, maxLength, ...typed } = field;
  const row = { ...typed, error: attempted ? field.error : null };
  if (kind === 'day' || kind === 'past') return <DateRow {...row} ahead={kind === 'day'} />;
  if (kind === undefined) return <AmountRow {...row} />;
  return (
    <FieldRow
      {...row}
      name={field.id}
      maxLength={maxLength}
      autoComplete="off"
      onChange={(event) => field.onChange(event.target.value)}
    />
  );
}

const fieldsOf = (cards: readonly SheetCard[]) => cards.flatMap((card) => card.fields);

/** Every short form of the app: values to type and options to pick, in a sheet. */
export function FieldSheet(props: FieldSheetProps) {
  const { cards, folded, problem = null, clear } = props;
  const [unfolded, setUnfolded] = useState(false);
  const inFold = fieldsOf(folded?.cards ?? []);
  const fields = [...fieldsOf(cards), ...inFold];
  const finish = async (change: Promise<unknown>, message = props.saved) => {
    await change;
    await props.changed();
    props.onDone(message);
  };
  const form = useSubmit(problemText, () => {
    const wrong = fields.find((f) => f.error !== null) ?? (problem === null ? null : fields[0]);
    return wrong == null ? () => finish(props.save()) : wrong.id;
  });
  const problems = form.attempted ? problemsOf(fields) : [];
  if (form.attempted && problem !== null && fields.every((f) => f.error === null)) {
    problems.push({ id: 'fields', error: problem });
  }
  // A problem in there has to be seen.
  const open = unfolded || (form.attempted && inFold.some((f) => f.error !== null));
  const shown = folded !== undefined && open ? [...cards, ...folded.cards] : cards;
  return (
    <Sheet title={props.title} busy={form.busy} onClose={props.onClose}>
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        {props.above}
        {shown.map((card) => (
          <Card key={card.title} id={`fields-${card.fields[0]?.id}`} title={card.title}>
            <Rows>
              {card.fields.map((field) => (
                <SheetRow key={field.id} field={field} attempted={form.attempted} />
              ))}
            </Rows>
          </Card>
        ))}
        {folded === undefined || open ? null : (
          <PlainRows>
            <Row label={folded.label} sub={folded.sub} onClick={() => setUnfolded(true)} />
          </PlainRows>
        )}
        <FieldProblems problems={problems} />
        {props.children === undefined ? null : <p className="text-meta">{props.children}</p>}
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
