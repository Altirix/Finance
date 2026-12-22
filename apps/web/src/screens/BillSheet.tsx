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
import { api } from '../api/client';
import { billsChanged } from '../api/queries';
import { today } from '../components/dates';
import { choice, FieldSheet, type SheetProps } from '../components/FieldSheet';
import { amountToInputText } from '../components/money';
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

interface BillSheetProps extends SheetProps {
  draft: BillDraft;
  accounts: readonly Account[];
}

/** Adds a bill or regular income, or changes or removes one. */
export function BillSheet({ draft: { id, bill }, accounts, ...sheet }: BillSheetProps) {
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
  const save = () => {
    const input: BillInput = {
      accountId,
      name,
      amount: comesIn ? (amount.amount ?? 0) : -(amount.amount ?? 0),
      every,
      // An untouched day stays counted from its first one: the 31st is not the 28th after February.
      startsOn: bill !== null && texts.due === due ? bill.startsOn : texts.due,
      text: match,
    };
    return id === null ? api.addBill(input) : api.changeBill(id, input);
  };
  return (
    <FieldSheet
      {...sheet}
      title={id === null ? 'Add bill' : 'Edit bill'}
      cards={[
        {
          title: 'Bill',
          fields: [
            {
              id: 'bill-name',
              kind: 'text',
              label: 'Name',
              placeholder: 'Rent, energy or wages',
              maxLength: MAX_ACCOUNT_NAME,
              value: texts.name,
              error: name.length < 2 ? 'Enter a name' : null,
              onChange: type('name'),
            },
            {
              id: 'bill-amount',
              label: 'Amount',
              unit: currency,
              value: texts.amount,
              error: amount.error ?? (amount.amount <= 0 ? 'Enter an amount above zero' : null),
              onChange: type('amount'),
            },
            choice({
              id: 'bill-direction',
              label: 'Money',
              value: comesIn ? 'in' : 'out',
              options: ['out', 'in'],
              name: (way) => (way === 'out' ? 'Goes out' : 'Comes in'),
              onChange: (way) => setComesIn(way === 'in'),
            }),
            choice({
              id: 'bill-account',
              label: 'Account',
              value: accountId,
              options: accounts.map((a) => a.id),
              name: (option) => accounts.find((a) => a.id === option)?.name ?? '',
              onChange: setAccount,
            }),
          ],
        },
        {
          title: 'When',
          fields: [
            choice({
              id: 'bill-every',
              label: 'Due',
              value: every,
              options: BILL_PERIODS,
              name: billPeriodLabel,
              onChange: setEvery,
            }),
            {
              id: 'bill-due',
              kind: 'day',
              label: 'Next on',
              value: texts.due,
              error: texts.due === '' ? 'Enter a date' : null,
              onChange: type('due'),
            },
          ],
        },
        {
          title: 'At the bank',
          fields: [
            {
              id: 'bill-text',
              kind: 'text',
              label: 'Text',
              sub: 'Finds its payments',
              placeholder: 'Same as the name',
              maxLength: MAX_MATCH_TEXT,
              value: texts.text,
              error: match.length < 2 ? 'Enter at least two letters of the name' : null,
              onChange: type('text'),
            },
          ],
        },
      ]}
      save={save}
      clear={
        id === null
          ? null
          : { words: 'Remove this bill', run: () => api.deleteBill(id), done: 'Bill removed.' }
      }
      changed={billsChanged}
      saved="Bill saved."
    />
  );
}
