import {
  accountGroupOf,
  basicRateRelief,
  hasTaxableInterest,
  holdsMoney,
  isMoneyOut,
  paymentKindsOf,
  type Account,
  type DailyValue,
  type Payment,
  type EntryKind,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { accountsChanged, paymentsQuery } from '../api/queries';
import { AmountInput } from '../components/AmountInput';
import { Card, List, Row, Rows, SelectRow } from '../components/Card';
import { dayText, today } from '../components/dates';
import { AmountRow, DateRow, FieldProblems, problemsOf } from '../components/FieldRow';
import { LoadProblem } from '../components/Loaded';
import { LongRows } from '../components/LongRows';
import { amountToInputText, formatAmount } from '../components/money';
import { FieldError } from '../components/Notice';
import { RemoveButton, SaveRow } from '../components/SaveRow';
import { Segments } from '../components/Segments';
import { Sheet } from '../components/Sheet';
import { useSubmit, type Submit } from '../components/useSubmit';
import { ownAmount } from './account-groups';
import { dayError, readAmount } from './amount-text';
import { otherSide, paymentKindName } from './payment-text';

const SHOWN = 5;

const VIEWS = { payments: 'Payments', interest: 'Interest', values: 'Values' } as const;
type View = keyof typeof VIEWS;

interface HistoryProps {
  account: Account;
  /** Every recorded value, newest first. */
  values: readonly DailyValue[];
  onPayment: (payment: Payment) => void;
  onValue: (value: DailyValue) => void;
}

/**
 * What was recorded for an account, one kind at a time: money paid in, added and moved, interest,
 * and values. Interest is apart, as some accounts pay it every day. A home or a debt has values only.
 */
export function History({ account, values, onPayment, onValue }: HistoryProps) {
  const query = useQuery({ ...paymentsQuery(account.id), enabled: holdsMoney(account.type) });
  const [picked, setPicked] = useState<View | null>(null);
  if (query.isError) return <LoadProblem query={query} />;
  const all = query.data ?? [];
  const interest = all.filter((p) => p.kind === 'interest');
  const payments = all.filter((p) => p.kind !== 'interest');
  const counts = { payments: payments.length, interest: interest.length, values: values.length };
  const views = (Object.keys(VIEWS) as View[]).filter((id) => counts[id] > 0);
  const view = picked !== null && views.includes(picked) ? picked : views[0];
  if (view === undefined) return null;
  return (
    <List id="history" title={views.length === 1 ? VIEWS[view] : 'History'}>
      {views.length === 1 ? null : (
        <Segments
          label="Shown in the history"
          value={view}
          options={views}
          text={(id) => VIEWS[id]}
          onChange={setPicked}
        />
      )}
      {view === 'values' ? (
        <LongRows key={view} items={values} limit={SHOWN}>
          {(value) => (
            <Row
              key={value.date}
              label={dayText(value.date)}
              value={formatAmount(ownAmount(account.type, value.amount), account.currency)}
              onClick={() => onValue(value)}
            />
          )}
        </LongRows>
      ) : (
        <LongRows key={view} items={view === 'interest' ? interest : payments} limit={SHOWN}>
          {(payment) => (
            <Row
              key={payment.id}
              label={paymentKindName(payment.kind)}
              sub={[dayText(payment.date), otherSide(payment)].filter(Boolean).join(' · ')}
              value={formatAmount(payment.amount, account.currency)}
              onClick={() => onPayment(payment)}
            />
          )}
        </LongRows>
      )}
    </List>
  );
}

interface SheetProps {
  account: Account;
  onClose: () => void;
  onDone: (message: string) => void;
}

interface OneSheetProps extends SheetProps {
  payment: Payment | null;
}

/** Adds a payment or interest, or corrects or removes one. */
export function PaymentSheet({ payment, ...props }: OneSheetProps) {
  const pension = accountGroupOf(props.account.type) === 'pensions';
  const [takingOut, setTakingOut] = useState(false);
  if (payment === null && pension && !takingOut) {
    return <PensionPaymentSheet {...props} onTakeOut={() => setTakingOut(true)} />;
  }
  if (payment !== null && payment.counterpart !== null) {
    return <LinkedTransferSheet {...props} payment={payment} />;
  }
  return (
    <OnePaymentSheet
      {...props}
      payment={payment}
      newKind={takingOut ? 'withdrawal' : 'contribution'}
    />
  );
}

function RemovePayment({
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
    <RemoveButton
      form={form}
      run={async () => {
        await api.deletePayment(account.id, payment.id);
        await accountsChanged();
        onDone(`${what} removed.`);
      }}
    >
      Remove this {what.toLowerCase()}
    </RemoveButton>
  );
}

function OnePaymentSheet({
  account,
  payment,
  newKind,
  onClose,
  onDone,
}: OneSheetProps & {
  /** The kind a new one starts with. */
  newKind: EntryKind;
}) {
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
  const dayProblem = form.attempted ? badDay : null;
  return (
    <Sheet
      title={`${payment === null ? 'Add' : 'Edit'} ${what}`}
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
          onChange={setText}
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
            <DateRow
              id="payment-date"
              label="Date"
              value={date}
              error={dayProblem}
              onChange={setDate}
            />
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
        <SaveRow form={form} />
        {payment?.removable === true ? (
          <RemovePayment form={form} account={account} payment={payment} onDone={onDone} />
        ) : null}
      </form>
    </Sheet>
  );
}

/** Both sides of a transfer belong together, so it is removed and recorded again, not edited. */
function LinkedTransferSheet({
  account,
  payment,
  onClose,
  onDone,
}: SheetProps & { payment: Payment }) {
  const form = useSubmit(problemText, () => null);
  return (
    <Sheet title={paymentKindName(payment.kind)} busy={form.busy} onClose={onClose}>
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
          <RemovePayment form={form} account={account} payment={payment} onDone={onDone} />
        ) : null}
      </div>
    </Sheet>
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
  const shown = (error: string | null) => (form.attempted ? error : null);
  return (
    <Sheet title="Add payment" busy={form.busy} onClose={onClose}>
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        <Card id="pension-payment" title={repeated ? 'Same as last time' : 'Paid in'}>
          <Rows>
            {fields.map(({ id, kind, label, text, error }) => (
              <AmountRow
                key={id}
                id={id}
                label={label}
                unit={currency}
                value={text}
                error={
                  shown(error) ??
                  (kind === 'contribution' && nothing ? shown('Enter an amount') : null)
                }
                onChange={(next) => set(kind, next)}
              />
            ))}
            <DateRow
              id="payment-date"
              label="Date"
              value={date}
              error={shown(badDay)}
              onChange={setDate}
            />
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
        <SaveRow form={form} />
        <button
          type="button"
          className="button button--ghost"
          disabled={form.busy}
          onClick={onTakeOut}
        >
          I took money out
        </button>
      </form>
    </Sheet>
  );
}
