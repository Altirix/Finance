import { useId, type ComponentType, type ReactNode } from 'react';
import { Link, useLocation } from '../app/router';
import { ChildLink } from './ChildLink';
import { Dropdown } from './Dropdown';
import { ChevronRightIcon } from './icons';
import '../styles/split-card.css';

/*
 * The shared card pieces: a card under a mono caps name,
 * label/value rows, More-style navigation rows and a segmented tab
 * row. Screens build forms and lists from these instead of their own markup.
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
  /** A mark before the label, as on More rows. */
  Icon?: ComponentType<{ className?: string }>;
  /** A mark of its own in place of the icon. */
  lead?: ReactNode;
  label: ReactNode;
  sub?: ReactNode;
  className?: string;
  children?: ReactNode;
}

/** One row: the label (and its second line) on the left, the value on the right. */
export function Row({ Icon, lead, label, sub, className, children }: RowProps) {
  return (
    <li className={className === undefined ? 'split-line' : `split-line ${className}`}>
      {lead ?? (Icon === undefined ? null : <Icon className="icon more__row-icon" />)}
      {whoLines(label, sub)}
      {children}
    </li>
  );
}

interface LinkRowProps {
  to: string;
  /** The row's tile or icon before the label. */
  lead?: ReactNode;
  label: ReactNode;
  sub?: ReactNode;
  /** The value on the right, before the ›. */
  value?: ReactNode;
  /** The link's name when the visible words are not enough ("Edit Stocks ISA"). */
  name?: string;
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

/** A row of a list in a card that opens the item. */
export function LinkRow({ to, lead, label, sub, value, name }: LinkRowProps) {
  return (
    <li>
      <Link className="split-line link-row" to={to} aria-label={name}>
        {lead}
        {whoLines(label, sub)}
        {value === undefined ? null : <span className="link-row__value">{value}</span>}
        <ChevronRightIcon className="icon link-row__chevron" />
      </Link>
    </li>
  );
}

interface ButtonRowProps {
  label: ReactNode;
  sub?: ReactNode;
  /** The figure or word on the right. */
  value: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}

/** A row of a list in a card that opens the item in a sheet, or picks it. */
export function ButtonRow({ label, sub, value, disabled, onClick }: ButtonRowProps) {
  return (
    <li>
      <button
        type="button"
        className="split-line link-row value-row"
        disabled={disabled}
        onClick={onClick}
      >
        {whoLines(label, sub)}
        <span className="text-amount">{value}</span>
      </button>
    </li>
  );
}

/** A list of More-style rows under its name. */
export function RowGroup(props: { id: string; heading: string; children: ReactNode }) {
  return (
    <List id={props.id} title={props.heading}>
      <Rows>{props.children}</Rows>
    </List>
  );
}

interface RowTextProps {
  label: ReactNode;
  sub?: ReactNode;
  /** A short value before the end mark, such as "GBP" or "None". */
  value?: ReactNode;
  /**
   * The mark on the left; without it an empty slot keeps the text in line with the rows above.
   * null: no slot, for a card whose rows have no marks at all.
   */
  Icon?: ComponentType<{ className?: string }> | null;
  /**
   * The icon in a 40px round tile, for a short list of ways to start something: `primary` fills it with the accent, for the way most people take.
   */
  tile?: 'primary' | 'plain';
  /** A mark of its own in place of the icon. */
  lead?: ReactNode;
}

interface NavRowProps extends RowTextProps {
  to: string;
  /** Shown muted and not a link. */
  disabled?: boolean;
  /** Red: opens a step that removes something, such as Delete account. */
  danger?: boolean;
}

/** The icon, label, second line and value of a More-style row. */
function RowText({
  label,
  sub,
  value,
  subId,
  Icon,
  tile,
  lead,
}: RowTextProps & { subId?: string }) {
  return (
    <>
      {lead !== undefined ? (
        lead
      ) : Icon === null ? null : Icon === undefined ? (
        <span className="more__row-icon" aria-hidden="true" />
      ) : tile === undefined ? (
        <Icon className="icon more__row-icon" />
      ) : (
        <span className={`more__row-tile more__row-tile--${tile}`} aria-hidden="true">
          <Icon className="icon" />
        </span>
      )}
      <span className="more__row-text">
        <span className="more__row-label">{label}</span>
        {sub === undefined ? null : (
          <span id={subId} className="more__row-sub">
            {sub}
          </span>
        )}
      </span>
      {value === undefined ? null : <span className="more__row-value">{value}</span>}
    </>
  );
}

/** A row that opens another screen: icon, label, second line, ›. */
export function NavRow({ to, disabled, danger, ...text }: NavRowProps) {
  // On a wide window the page opens in a panel beside this list: its row stays marked.
  const { pathname } = useLocation();
  const current = pathname === to || pathname.startsWith(`${to}/`);
  if (disabled === true) {
    return (
      <span className="more__row more__row--disabled" aria-disabled="true">
        <RowText {...text} />
        <ChevronRightIcon className="icon more__row-chevron" />
      </span>
    );
  }
  return (
    // Back on the opened screen returns here, also where its fixed parent is another screen.
    <ChildLink
      to={to}
      className={danger === true ? 'more__row more__row--danger' : 'more__row'}
      aria-current={current ? 'true' : undefined}
    >
      <RowText {...text} />
      <ChevronRightIcon className="icon more__row-chevron" />
    </ChildLink>
  );
}

interface ActionRowProps extends RowTextProps {
  /** The mark on the right: › by default, a download arrow for a file, none for a step done here. */
  End?: ComponentType<{ className?: string }> | null;
  /** Red: a step that removes something, such as Delete account. */
  danger?: boolean;
  disabled?: boolean;
  /** The button's name when the label alone does not say what it does; the sub line describes it. */
  name?: string;
  onClick: () => void;
}

/** A More-style row that does something on this screen, such as a download or opening a sheet. */
export function ActionRow(props: ActionRowProps) {
  const { End = ChevronRightIcon, name, danger, disabled, onClick, ...text } = props;
  const subId = useId();
  return (
    <button
      type="button"
      className={
        danger ? 'more__row more__row--button more__row--danger' : 'more__row more__row--button'
      }
      disabled={disabled}
      aria-label={name}
      aria-describedby={name === undefined || text.sub === undefined ? undefined : subId}
      onClick={onClick}
    >
      <RowText {...text} subId={subId} />
      {End === null ? null : <End className="icon more__row-chevron" />}
    </button>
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
    <Row label={<label htmlFor={id}>{label}</label>} sub={sub} className="pick-row">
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
    </Row>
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
    <Row
      label={<label htmlFor={props.id}>{props.label}</label>}
      sub={props.sub}
      className="pick-row"
    >
      <Choice {...props} valueClass="pick-row__value" />
    </Row>
  );
}
