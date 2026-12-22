import {
  accountGroupOf,
  basicRateRelief,
  hasTaxableInterest,
  isMoneyOut,
  paymentKindsOf,
  type Account,
  type Payment,
  type EntryKind,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api, problemText } from '../api/client';
import { accountsChanged, paymentsQuery } from '../api/queries';
import { AmountInput } from '../components/AmountInput';
import { BottomSheet } from '../components/BottomSheet';
import { Card, Rows, SelectRow } from '../components/Card';
import { dayText, today } from '../components/dates';
import { FieldProblems, FieldRow, problemsOf } from '../components/FieldRow';
import { amountToInputText, cleanAmountText, formatAmount } from '../components/money';
import { FieldError } from '../components/Notice';
import { useModal } from '../components/useModal';
import { useSubmit, type Submit } from '../components/useSubmit';
import { dayError, readAmount } from './amount-text';
import { LoadProblem } from './parts';
import { otherSide, paymentKindName } from './payment-text';
import '../styles/details-card.css';

const PAYMENTS_SHOWN = 6;
const INTEREST_SHOWN = 3;

/** What was paid in, added and moved. Nothing is drawn while there is none. */
export function PaymentsCard({
  account,
  onOpen,
}: {
  account: Account;
  onOpen: (payment: Payment) => void;
}) {
  const payments = useQuery(paymentsQuery(account.id));
  if (payments.isError) {
    return <LoadProblem error={payments.error} onRetry={() => void payments.refetch()} />;
  }
  const rows = (payments.data ?? []).filter((p) => p.kind !== 'interest');
  if (rows.length === 0) return null;
  return (
    <Card id="payments" title="Payments">
      <PaymentRows account={account} rows={rows} count={PAYMENTS_SHOWN} onOpen={onOpen} />
    </Card>
  );
}

/**
 * Interest on its own, as some accounts pay it every day. It is always here for an account whose
 * interest can be taxed, with a way to add it.
 */
export function InterestCard({
  account,
  onOpen,
  onAdd,
}: {
  account: Account;
  onOpen: (payment: Payment) => void;
  onAdd: () => void;
}) {
  // PaymentsCard reads the same list and says so when it cannot be loaded.
  const rows = (useQuery(paymentsQuery(account.id)).data ?? []).filter(
    (p) => p.kind === 'interest',
  );
  const taxable = hasTaxableInterest(account.type);
  if (rows.length === 0 && !taxable) return null;
  return (
    <Card id="interest" title="Interest">
      <PaymentRows account={account} rows={rows} count={INTEREST_SHOWN} onOpen={onOpen} />
      {taxable ? (
        <button type="button" className="button button--ghost" onClick={onAdd}>
          Add interest
        </button>
      ) : null}
    </Card>
  );
}

interface PaymentRowsProps {
  account: Account;
  rows: readonly Payment[];
  /** How many are shown before the rest is asked for. */
  count: number;
  onOpen: (payment: Payment) => void;
}

function PaymentRows({ account, rows, count, onOpen }: PaymentRowsProps) {
  const [all, setAll] = useState(false);
  if (rows.length === 0) return null;
  const shown = all ? rows : rows.slice(0, count);
  return (
    <>
      <Rows>
        {shown.map((payment) => {
          const other = otherSide(payment);
          return (
            <li key={payment.id}>
              <button
                type="button"
                className="split-line link-row value-row"
                onClick={() => onOpen(payment)}
              >
                <span className="split-line__who">
                  <span className="split-line__name">{paymentKindName(payment.kind)}</span>
                  <span className="split-line__sub">
                    {dayText(payment.date)}
                    {other === undefined ? null : ` · ${other}`}
                  </span>
                </span>
                <span className="text-amount">
                  {formatAmount(payment.amount, account.currency)}
                </span>
              </button>
            </li>
          );
        })}
      </Rows>
      {shown.length === rows.length ? null : (
        <button type="button" className="button button--ghost" onClick={() => setAll(true)}>
          Show all {rows.length}
        </button>
      )}
    </>
  );
}

interface SheetProps {
  account: Account;
  onClose: () => void;
  onDone: (message: string) => void;
}

interface OneSheetProps extends SheetProps {
  payment: Payment | null;
  /** The kind a new one starts with. */
  newKind: EntryKind;
}

/** Adds a payment or interest, or corrects or removes one. */
export function PaymentSheet({ payment, newKind, ...props }: OneSheetProps) {
  const pension = accountGroupOf(props.account.type) === 'pensions';
  const [takingOut, setTakingOut] = useState(false);
  if (payment === null && pension && !takingOut) {
    return <PensionPaymentSheet {...props} onTakeOut={() => setTakingOut(true)} />;
  }
  if (payment !== null && payment.counterpart !== null) {
    return <LinkedTransferSheet {...props} payment={payment} />;
  }
  return (
    <OnePaymentSheet {...props} payment={payment} newKind={takingOut ? 'withdrawal' : newKind} />
  );
}

function DateCard(props: { value: string; error: string | null; onChange: (day: string) => void }) {
  return (
    <FieldRow
      id="payment-date"
      name="payment-date"
      type="date"
      label="Date"
      max={today()}
      value={props.value}
      error={props.error}
      onChange={(event) => props.onChange(event.target.value)}
    />
  );
}

function SaveButton({ form }: { form: Submit<string> }) {
  return (
    <>
      <FieldError>{form.problem}</FieldError>
      <button type="submit" className="button button--block" disabled={form.busy}>
        {form.busy ? 'Saving' : 'Save'}
      </button>
    </>
  );
}

function RemoveButton({
  form,
  account,
  payment,
  onDone,
}: {
  form: Submit<string>;
  account: Account;
  payment: Payment;
  onDone: (message: string) => void;
}) {
  const what =
    payment.counterpart !== null
      ? 'Transfer'
      : payment.kind === 'interest'
        ? 'Interest'
        : 'Payment';
  return (
    <button
      type="button"
      className="button button--block button--secondary"
      disabled={form.busy}
      onClick={() =>
        form.run(async () => {
          await api.deletePayment(account.id, payment.id);
          await accountsChanged();
          onDone(`${what} removed.`);
        })
      }
    >
      Remove this {what.toLowerCase()}
    </button>
  );
}

function OnePaymentSheet({ account, payment, newKind, onClose, onDone }: OneSheetProps) {
  const titleId = useId();
  const { currency } = account;
  const usual = paymentKindsOf(account.type);
  // A connection or file can take a transfer for a payment, so an existing one can become either.
  const kinds: EntryKind[] =
    payment === null
      ? [...usual]
      : [...new Set<EntryKind>([...usual, 'transfer_in', 'transfer_out', payment.kind])];
  const [kind, setKind] = useState<EntryKind>(payment?.kind ?? newKind);
  const [text, setText] = useState(
    payment === null ? '' : amountToInputText(Math.abs(payment.amount), currency),
  );
  const [date, setDate] = useState(payment?.date ?? today());
  const what = kind === 'interest' ? 'interest' : 'payment';
  const amount = readAmount(text, currency);
  const amountError = amount.error ?? (amount.amount > 0 ? null : 'Enter an amount above zero');
  const badDay = dayError(date, today());
  const form = useSubmit(problemText, () => {
    if (amount.amount === null || amountError !== null) return 'payment-amount';
    if (badDay !== null) return 'payment-date';
    const signed = isMoneyOut(kind) ? -amount.amount : amount.amount;
    return async () => {
      if (payment === null) {
        await api.addPayments(account.id, { date, payments: [{ kind, amount: signed }] });
      } else {
        await api.changePayment(account.id, payment.id, { kind, date, amount: signed });
      }
      await accountsChanged();
      onDone(kind === 'interest' ? 'Interest saved.' : 'Payment saved.');
    };
  });
  const modal = useModal(onClose, form.busy);
  const dayProblem = form.attempted ? badDay : null;
  return (
    <BottomSheet
      modal={modal}
      titleId={titleId}
      title={`${payment === null ? 'Add' : 'Edit'} ${what}`}
      closeLabel="Close"
      busy={form.busy}
      onClose={onClose}
    >
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        <AmountInput
          id="payment-amount"
          label="Amount"
          currency={currency}
          value={text}
          error={form.attempted ? amountError : null}
          autoFocus
          onChange={(next) => setText(cleanAmountText(next))}
        />
        <Card id="payment-details" title="Details">
          <Rows>
            <SelectRow
              id="payment-kind"
              label="Kind"
              value={kind}
              options={kinds}
              name={paymentKindName}
              onChange={setKind}
            />
            <DateCard value={date} error={dayProblem} onChange={setDate} />
          </Rows>
        </Card>
        <FieldProblems
          problems={problemsOf([{ id: 'payment-date', value: date, error: dayProblem }])}
        />
        {kind === 'interest' && hasTaxableInterest(account.type) ? (
          <p className="text-meta">
            Use the amount before tax and the day it was paid. One total for a tax year works too,
            with a date in that year. For a joint account, enter only your share.
          </p>
        ) : null}
        <SaveButton form={form} />
        {payment?.removable === true ? (
          <RemoveButton form={form} account={account} payment={payment} onDone={onDone} />
        ) : null}
      </form>
    </BottomSheet>
  );
}

/** Both sides of a transfer belong together, so it is removed and recorded again, not edited. */
function LinkedTransferSheet({
  account,
  payment,
  onClose,
  onDone,
}: SheetProps & { payment: Payment }) {
  const titleId = useId();
  const form = useSubmit(problemText, () => null);
  const modal = useModal(onClose, form.busy);
  return (
    <BottomSheet
      modal={modal}
      titleId={titleId}
      title={paymentKindName(payment.kind)}
      closeLabel="Close"
      busy={form.busy}
      onClose={onClose}
    >
      <div className="stack">
        <p>
          {formatAmount(Math.abs(payment.amount), account.currency)} · {dayText(payment.date)}
          <br />
          {otherSide(payment)}
        </p>
        <p className="text-meta">
          To change it, remove it and record it again. Removing it takes it out of both accounts.
          Values stay as they are.
        </p>
        <FieldError>{form.problem}</FieldError>
        {payment.removable ? (
          <RemoveButton form={form} account={account} payment={payment} onDone={onDone} />
        ) : null}
      </div>
    </BottomSheet>
  );
}

const PENSION_FIELDS = [
  { kind: 'contribution', label: 'You paid' },
  { kind: 'employer_contribution', label: 'Employer paid' },
  { kind: 'tax_relief', label: 'Tax relief' },
] as const;
type PensionKind = (typeof PENSION_FIELDS)[number]['kind'];
type PensionTexts = Record<PensionKind, string>;

/** The amounts of the newest day with a payment: most months repeat the one before. */
function lastPayment(payments: readonly Payment[], currency: string): PensionTexts {
  const isPaid = (p: Payment) => PENSION_FIELDS.some((f) => f.kind === p.kind);
  const day = payments.find(isPaid)?.date;
  const textOf = (kind: PensionKind) => {
    const sum = payments
      .filter((p) => p.date === day && p.kind === kind)
      .reduce((total, p) => total + p.amount, 0);
    return sum > 0 ? amountToInputText(sum, currency) : '';
  };
  return {
    contribution: textOf('contribution'),
    employer_contribution: textOf('employer_contribution'),
    tax_relief: textOf('tax_relief'),
  };
}

/** One month of a pension in one go: yours, your employer's and the tax relief. */
function PensionPaymentSheet({
  account,
  onClose,
  onDone,
  onTakeOut,
}: SheetProps & { onTakeOut: () => void }) {
  const titleId = useId();
  const { currency } = account;
  const payments = useQuery(paymentsQuery(account.id)).data ?? [];
  const [typed, setTyped] = useState<Partial<PensionTexts>>({});
  const [date, setDate] = useState(today);
  const last = lastPayment(payments, currency);
  const texts: PensionTexts = { ...last, ...typed };
  const repeated = Object.keys(typed).length === 0 && Object.values(last).some((t) => t !== '');
  const set = (kind: PensionKind, text: string) =>
    // From the first change on, the amounts are what is on screen, not what was paid last time.
    setTyped({ ...texts, [kind]: text });

  const fields = PENSION_FIELDS.map(({ kind, label }) => {
    const text = texts[kind];
    const read = text.trim() === '' ? { amount: 0, error: null } : readAmount(text, currency);
    const error = read.error ?? (read.amount < 0 ? 'Enter an amount above zero' : null);
    return { id: `pension-${kind}`, kind, label, text, amount: read.amount ?? 0, error };
  });
  const paid = fields[0]?.error === null ? fields[0].amount : 0;
  const relief = basicRateRelief(paid);
  const badDay = dayError(date, today());
  const nothing = fields.every((f) => f.error === null && f.amount === 0);

  const form = useSubmit(problemText, () => {
    const wrong = fields.find((f) => f.error !== null);
    if (wrong !== undefined) return wrong.id;
    if (nothing) return 'pension-contribution';
    if (badDay !== null) return 'payment-date';
    return async () => {
      await api.addPayments(account.id, {
        date,
        payments: fields.flatMap(({ kind, amount }) => (amount === 0 ? [] : [{ kind, amount }])),
      });
      await accountsChanged();
      onDone('Payment saved.');
    };
  });
  const modal = useModal(onClose, form.busy);
  const shown = (error: string | null) => (form.attempted ? error : null);
  return (
    <BottomSheet
      modal={modal}
      titleId={titleId}
      title="Add payment"
      closeLabel="Close"
      busy={form.busy}
      onClose={onClose}
    >
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        <Card id="pension-payment" title={repeated ? 'Same as last time' : 'Paid in'}>
          <Rows>
            {fields.map(({ id, kind, label, text, error }) => (
              <FieldRow
                key={id}
                id={id}
                name={id}
                label={label}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                unit={currency}
                value={text}
                error={
                  shown(error) ??
                  (kind === 'contribution' && nothing ? shown('Enter an amount') : null)
                }
                onChange={(event) => set(kind, cleanAmountText(event.target.value))}
              />
            ))}
            <DateCard value={date} error={shown(badDay)} onChange={setDate} />
          </Rows>
        </Card>
        <FieldProblems
          problems={problemsOf([
            ...fields.map((f) => ({
              id: f.id,
              label: f.label,
              value: f.text,
              error: shown(f.error),
            })),
            { id: 'payment-date', value: date, error: shown(badDay) },
          ])}
        />
        {texts.tax_relief === '' && relief > 0 ? (
          <div className="stack">
            <p className="text-meta">
              If this came from pay that was already taxed, your provider claims 20% tax relief and
              adds it. If it was taken before tax, leave tax relief empty.
            </p>
            <button
              type="button"
              className="button button--block button--secondary"
              onClick={() => set('tax_relief', amountToInputText(relief, currency))}
            >
              Add {formatAmount(relief, currency)} tax relief
            </button>
          </div>
        ) : null}
        <SaveButton form={form} />
        <button
          type="button"
          className="button button--ghost"
          disabled={form.busy}
          onClick={onTakeOut}
        >
          I took money out
        </button>
      </form>
    </BottomSheet>
  );
}
