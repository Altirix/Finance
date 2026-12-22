import {
  accountGroupOf,
  BILL_PERIODS,
  billPeriodLabel,
  HOME_CURRENCY,
  MAX_ACCOUNT_NAME,
  MAX_MATCH_TEXT,
  nextDue,
  type Account,
  type BillInput,
  type BillPeriod,
} from '@finance/core';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { billsChanged } from '../api/queries';
import { Card, Rows, SelectRow } from '../components/Card';
import { today } from '../components/dates';
import { AmountRow, DateRow, FieldProblems, FieldRow, problemsOf } from '../components/FieldRow';
import { amountToInputText } from '../components/money';
import { SaveRow } from '../components/SaveRow';
import { Sheet } from '../components/Sheet';
import { useSubmit } from '../components/useSubmit';
import { readAmount } from './amount-text';

/** The accounts that can pay a bill, current accounts first. */
export const cashAccounts = (accounts: readonly Account[]): Account[] =>
  accounts
    .filter((a) => accountGroupOf(a.type) === 'cash')
    .sort((a, b) => Number(b.type === 'current') - Number(a.type === 'current'));

/** No `id`: a new bill, filled in from `bill` when there is one. */
export interface BillDraft {
  id: string | null;
  bill: BillInput | null;
}

interface BillSheetProps {
  draft: BillDraft;
  accounts: readonly Account[];
  onClose: () => void;
  onDone: (message: string) => void;
}

/** Adds a bill or regular income, or changes or removes one. */
export function BillSheet({ draft: { id, bill }, accounts, onClose, onDone }: BillSheetProps) {
  const [accountId, setAccount] = useState(bill?.accountId ?? accounts[0]?.id ?? '');
  const currency = accounts.find((a) => a.id === accountId)?.currency ?? HOME_CURRENCY;
  const due = bill === null ? '' : nextDue(bill, today());
  const [texts, setTexts] = useState({
    name: bill?.name ?? '',
    amount: bill === null ? '' : amountToInputText(Math.abs(bill.amount), currency),
    due,
    // Left empty where it only repeats the name.
    text: bill === null || bill.text === bill.name ? '' : bill.text,
  });
  const [comesIn, setComesIn] = useState((bill?.amount ?? 0) > 0);
  const [every, setEvery] = useState<BillPeriod>(bill?.every ?? 'month');
  const type = (field: keyof typeof texts) => (text: string) =>
    setTexts((now) => ({ ...now, [field]: text }));

  const name = texts.name.trim();
  const match = texts.text.trim() || name;
  const amount = readAmount(texts.amount, currency);
  const fields = [
    { id: 'bill-name', value: texts.name, error: name.length < 2 ? 'Enter a name' : null },
    {
      id: 'bill-amount',
      value: texts.amount,
      error: amount.error ?? (amount.amount <= 0 ? 'Enter an amount above zero' : null),
    },
    { id: 'bill-due', value: texts.due, error: texts.due === '' ? 'Enter a date' : null },
    {
      id: 'bill-text',
      value: texts.text,
      error: match.length < 2 ? 'Enter at least two letters of the name' : null,
    },
  ];
  const form = useSubmit(problemText, () => {
    const wrong = fields.find((f) => f.error !== null);
    if (wrong !== undefined) return wrong.id;
    if (amount.amount === null) return null;
    const input: BillInput = {
      accountId,
      name,
      amount: comesIn ? amount.amount : -amount.amount,
      every,
      // An untouched day stays counted from its first one: the 31st is not the 28th after February.
      startsOn: bill !== null && texts.due === due ? bill.startsOn : texts.due,
      text: match,
    };
    return async () => {
      await (id === null ? api.addBill(input) : api.changeBill(id, input));
      await billsChanged();
      onDone('Bill saved.');
    };
  });
  const problems = form.attempted ? fields : [];
  const errorOf = (field: string) => problems.find((f) => f.id === field)?.error ?? null;
  return (
    <Sheet title={id === null ? 'Add bill' : 'Edit bill'} busy={form.busy} onClose={onClose}>
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        <Card id="bill-fields" title="Bill">
          <Rows>
            <FieldRow
              id="bill-name"
              name="bill-name"
              label="Name"
              placeholder="Rent, energy or wages"
              maxLength={MAX_ACCOUNT_NAME}
              autoComplete="off"
              value={texts.name}
              error={errorOf('bill-name')}
              onChange={(event) => type('name')(event.target.value)}
            />
            <AmountRow
              id="bill-amount"
              label="Amount"
              unit={currency}
              value={texts.amount}
              error={errorOf('bill-amount')}
              onChange={type('amount')}
            />
            <SelectRow
              id="bill-direction"
              label="Money"
              value={comesIn ? 'in' : 'out'}
              options={['out', 'in']}
              name={(way) => (way === 'out' ? 'Goes out' : 'Comes in')}
              onChange={(way) => setComesIn(way === 'in')}
            />
            <SelectRow
              id="bill-account"
              label="Account"
              value={accountId}
              options={accounts.map((a) => a.id)}
              name={(option) => accounts.find((a) => a.id === option)?.name ?? ''}
              onChange={setAccount}
            />
          </Rows>
        </Card>
        <Card id="bill-due-card" title="When">
          <Rows>
            <SelectRow
              id="bill-every"
              label="Due"
              value={every}
              options={BILL_PERIODS}
              name={billPeriodLabel}
              onChange={setEvery}
            />
            <DateRow
              id="bill-due"
              label="Next on"
              ahead
              value={texts.due}
              error={errorOf('bill-due')}
              onChange={type('due')}
            />
          </Rows>
        </Card>
        <Card id="bill-bank" title="At the bank">
          <Rows>
            <FieldRow
              id="bill-text"
              name="bill-text"
              label="Text"
              sub="Finds its payments"
              placeholder="Same as the name"
              maxLength={MAX_MATCH_TEXT}
              autoComplete="off"
              value={texts.text}
              error={errorOf('bill-text')}
              onChange={(event) => type('text')(event.target.value)}
            />
          </Rows>
        </Card>
        <FieldProblems problems={problemsOf(problems)} />
        <SaveRow form={form} />
        {id === null ? null : (
          <button
            type="button"
            className="button button--block button--secondary"
            disabled={form.busy}
            onClick={() =>
              form.run(async () => {
                await api.deleteBill(id);
                await billsChanged();
                onDone('Bill removed.');
              })
            }
          >
            Remove this bill
          </button>
        )}
      </form>
    </Sheet>
  );
}
