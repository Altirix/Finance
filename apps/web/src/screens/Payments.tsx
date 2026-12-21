import {
  accountGroupOf,
  basicRateRelief,
  isMoneyOut,
  paymentKindsOf,
  type Account,
  type Payment,
  type PaymentKind,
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

/** What was paid in, added and moved. Nothing is drawn while there is none. */
export function PaymentsCard({
  account,
  onOpen,
}: {
  account: Account;
  onOpen: (payment: Payment) => void;
}) {
  const payments = useQuery(paymentsQuery(account.id));
  const [all, setAll] = useState(false);
  if (payments.isError) {
    return <LoadProblem error={payments.error} onRetry={() => void payments.refetch()} />;
  }
  const rows = payments.data ?? [];
  if (rows.length === 0) return null;
  const shown = all ? rows : rows.slice(0, PAYMENTS_SHOWN);
  return (
    <Card id="payments" title="Payments">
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
    </Card>
  );
}

interface SheetProps {
  account: Account;
  onClose: () => void;
  onDone: (message: string) => void;
}

/** Adds a payment, or corrects or removes one. */
export function PaymentSheet({ payment, ...props }: SheetProps & { payment: Payment | null }) {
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
      firstKind={takingOut ? 'withdrawal' : 'contribution'}
    />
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
  return (
    <button
      type="button"
      className="button button--block button--secondary"
      disabled={form.busy}
      onClick={() =>
        form.run(async () => {
          await api.deletePayment(account.id, payment.id);
          await accountsChanged();
          onDone(payment.counterpart === null ? 'Payment removed.' : 'Transfer removed.');
        })
      }
    >
      {payment.counterpart === null ? 'Remove this payment' : 'Remove this transfer'}
    </button>
  );
}

function OnePaymentSheet({
  account,
  payment,
  firstKind,
  onClose,
  onDone,
}: SheetProps & { payment: Payment | null; firstKind: PaymentKind }) {
  const titleId = useId();
  const { currency } = account;
  const usual = paymentKindsOf(account.type);
  // A connection or file can take a transfer for a payment, so an existing one can become either.
  const kinds: PaymentKind[] =
    payment === null
      ? [...usual]
      : [...new Set<PaymentKind>([...usual, 'transfer_in', 'transfer_out', payment.kind])];
  const [kind, setKind] = useState<PaymentKind>(payment?.kind ?? firstKind);
  const [text, setText] = useState(
    payment === null ? '' : amountToInputText(Math.abs(payment.amount), currency),
  );
  const [date, setDate] = useState(payment?.date ?? today());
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
      onDone('Payment saved.');
    };
  });
  const modal = useModal(onClose, form.busy);
  const dayProblem = form.attempted ? badDay : null;
  return (
    <BottomSheet
      modal={modal}
      titleId={titleId}
      title={payment === null ? 'Add payment' : 'Edit payment'}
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
