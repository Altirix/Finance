import { useContext, type ComponentType, type ReactNode } from 'react';
import { pageBehind } from '../app/panels';
import { useLocation } from '../app/router';
import { ChildLink } from './ChildLink';
import { Dropdown } from './Dropdown';
import { InPanel } from './HeaderSlot';
import { ChevronRightIcon } from './icons';
import { Meter, type MeterProps } from './Meter';
import '../styles/split-card.css';

/*
 * The shared card pieces: a card or a list under a mono caps name, and the rows in it. Screens
 * build forms and lists from these instead of their own markup.
 */

interface CardProps {
  /** Id of the title, for `aria-labelledby` of the card and of controls inside it. */
  id: string;
  title: ReactNode;
  /** The muted part after the title: "· 3 accounts". */
  count?: ReactNode;
  /** Something at the right end of the name's line, such as "Preset ▾". */
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** A section's name, mono caps above its content; `action` sits at the right end of the line. */
export function SectionLabel({
  id,
  action,
  children,
}: {
  id?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const label = (
    <h2 id={id} className="text-meta text-caps section-label">
      {children}
    </h2>
  );
  if (action === undefined) return label;
  return (
    <div className="section-label__line">
      {label}
      {action}
    </div>
  );
}

/** A section's name, then its content in a box (`split-card`) or on the page (`plain-list`). */
function NamedSection({ id, title, count, action, className, children }: CardProps) {
  return (
    <section className="card-section" aria-labelledby={id}>
      <SectionLabel id={id} action={action}>
        {title}
        {count === undefined ? null : <> · {count}</>}
      </SectionLabel>
      <div className={className}>{children}</div>
    </section>
  );
}

/**
 * A card under its name. Card or no card: is it one thing, or several things of one kind? One
 * thing gets a card: something you fill in, one record and its facts, or a chart. Several things
 * are a `List`. A button never looks like a card. The label line, then whatever the screen puts in
 * it (usually `Rows`).
 */
export function Card({ className, ...props }: CardProps) {
  return (
    <NamedSection
      {...props}
      className={className === undefined ? 'split-card' : `split-card ${className}`}
    />
  );
}

/**
 * Several things of one kind under its name, each row standing on its own: plain rows on the page,
 * no box and no lines between them, each row led by its icon or tile. Rows with nothing to lead
 * them, such as bare numbers, stay in a `Card`.
 */
export function List(props: Omit<CardProps, 'className'>) {
  return <NamedSection {...props} className="plain-list" />;
}

/** A list's rows with no name above them. */
export function PlainRows({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="plain-list">
      <Rows label={label}>{children}</Rows>
    </div>
  );
}

/** The list of rows inside a card. */
export function Rows({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className="split-card__rows">
      {children}
    </ul>
  );
}

interface RowProps {
  /** A mark before the label. Rows with one have no lines between them. */
  Icon?: ComponentType<{ className?: string }>;
  label: ReactNode;
  sub?: ReactNode;
  /** The figure or word on the right. */
  value?: ReactNode;
  /** A bar under the row: how much of a limit is used, or this one beside the largest. */
  meter?: MeterProps;
  /** The page that the row opens. Back returns here. */
  to?: string;
  /** What a press does, most often opening a sheet. */
  onClick?: () => void;
  /** The press does its work here and opens nothing, such as a download: no arrow. */
  here?: boolean;
  /** Red: a step that removes something, such as Delete account. */
  danger?: boolean;
  disabled?: boolean;
}

/**
 * The one row of the app: the label and its second line on the left, the value on the right. An
 * arrow means that it opens something. No arrow and no icon means that it only shows.
 */
export function Row({ Icon, label, sub, value, meter, to, onClick, ...how }: RowProps) {
  const { here = false, danger = false, disabled } = how;
  // On a wide window the page opens in a panel beside this list: its row stays marked.
  const { pathname } = useLocation();
  const besidePanel = !useContext(InPanel) && pageBehind(pathname) !== null;
  const inside = (
    <>
      {Icon === undefined ? null : <Icon className="icon split-line__icon" />}
      {whoLines(label, sub)}
      {value === undefined ? null : <span className="text-amount split-line__amount">{value}</span>}
      {here || (to ?? onClick) === undefined ? null : (
        <ChevronRightIcon className="icon split-line__arrow" />
      )}
      {meter === undefined ? null : <Meter {...meter} />}
    </>
  );
  const look = danger ? 'split-line link-row link-row--danger' : 'split-line link-row';
  if (to !== undefined) {
    const [page] = to.split('?');
    const current = besidePanel && (pathname === page || pathname.startsWith(`${page}/`));
    return (
      <li>
        <ChildLink to={to} className={look} aria-current={current ? 'true' : undefined}>
          {inside}
        </ChildLink>
      </li>
    );
  }
  if (onClick === undefined) return <li className="split-line">{inside}</li>;
  return (
    <li>
      <button type="button" className={look} disabled={disabled} onClick={onClick}>
        {inside}
      </button>
    </li>
  );
}

/** A row's label and its muted second line. */
function whoLines(label: ReactNode, sub?: ReactNode) {
  return (
    <span className="split-line__who">
      <span className="split-line__name">{label}</span>
      {sub === undefined ? null : <span className="split-line__sub">{sub}</span>}
    </span>
  );
}

/** A row that a control lies over: the press picks. */
function PickRow(props: { id: string; label: ReactNode; sub?: ReactNode; children: ReactNode }) {
  return (
    <li className="split-line pick-row">
      {whoLines(<label htmlFor={props.id}>{props.label}</label>, props.sub)}
      {props.children}
    </li>
  );
}

/** A list of rows that go somewhere, under its name. */
export function RowGroup(props: { id: string; heading: string; children: ReactNode }) {
  return (
    <List id={props.id} title={props.heading}>
      <Rows>{props.children}</Rows>
    </List>
  );
}

interface FileRowProps {
  id: string;
  label: ReactNode;
  sub?: ReactNode;
  /** The chosen files' names, or "Choose files" before any is picked. */
  value: string;
  accept: string;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
}

/** A card row that picks files: "Files · Choose files ›". A native file input over the row picks. */
export function FileRow({ id, label, sub, value, accept, disabled, onFiles }: FileRowProps) {
  return (
    <PickRow id={id} label={label} sub={sub}>
      <span className="pick-row__value" aria-hidden="true">
        {value} ›
      </span>
      <input
        id={id}
        className="pick-row__input"
        type="file"
        multiple
        accept={accept}
        disabled={disabled}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // Cleared, so the same file can be picked again after it was changed.
          event.target.value = '';
          if (files.length > 0) onFiles(files);
        }}
      />
    </PickRow>
  );
}

interface SelectRowProps<T extends string> {
  id: string;
  label: ReactNode;
  sub?: ReactNode;
  value: T;
  options: readonly T[];
  /** The options under headings ("Common currencies", "All currencies") instead of `options`. */
  groups?: readonly { label: string; options: readonly T[] }[];
  /** The words of each option; the chosen one shows on the right with a ▾. */
  name: (option: T) => string;
  /** The select's own name when the visible label is not enough . */
  selectLabel?: string;
  optionDisabled?: (option: T) => boolean;
  invalid?: boolean;
  disabled?: boolean;
  onChange: (option: T) => void;
}

/** The chosen option's words with a ▾, and a clear button over the whole row that opens the list. */
function Choice<T extends string>(props: SelectRowProps<T> & { valueClass: string }) {
  return (
    <>
      <span className={props.valueClass} aria-hidden="true">
        {props.name(props.value)} ▾
      </span>
      <Dropdown
        id={props.id}
        className="pick-row__input"
        value={props.value}
        options={props.options}
        groups={props.groups}
        name={props.name}
        optionDisabled={props.optionDisabled}
        label={props.selectLabel}
        invalid={props.invalid}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    </>
  );
}

/** A card row whose value is a choice: "Period · All ▾". The row opens the app's dropdown. */
export function SelectRow<T extends string>(props: SelectRowProps<T>) {
  return (
    <PickRow id={props.id} label={props.label} sub={props.sub}>
      <Choice {...props} valueClass="pick-row__value" />
    </PickRow>
  );
}
