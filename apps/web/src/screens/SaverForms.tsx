import {
  HOME_CURRENCY,
  MAX_ACCOUNT_NAME,
  MAX_TERM_MONTHS,
  PLAN_MONTHS,
  TAX_BANDS,
  addMonths,
  savingsTaxRate,
  type SaversAnswer,
  type TaxBand,
} from '@finance/core';
import { useState } from 'react';
import { api } from '../api/client';
import { saversChanged } from '../api/queries';
import { monthText, today } from '../components/dates';
import { choice, FieldSheet, type SheetField, type SheetProps } from '../components/FieldSheet';
import { amountToInputText } from '../components/money';
import { readPounds, readRate } from './amount-text';

const toText = (amount: number) => amountToInputText(amount, HOME_CURRENCY);

type TaxChoice = TaxBand | 'none';
const BAND_WORDS: Record<TaxBand, string> = {
  basic: 'basic',
  higher: 'higher',
  additional: 'additional',
};

/** What there is to save, and what it earns while it waits. */
export function SaverMoneySheet({
  money,
  ...sheet
}: SheetProps & { money: SaversAnswer['money'] }) {
  const [availableText, setAvailable] = useState(money === null ? '' : toText(money.available));
  const [monthlyText, setMonthly] = useState(money === null ? '' : toText(money.monthly));
  const [rateText, setRate] = useState(money?.easyRate ?? '');
  const [taxFree, setTaxFree] = useState(money?.easyTaxFree ?? false);
  const [tax, setTax] = useState<TaxChoice>(money?.taxBand ?? 'none');
  const available = readPounds(availableText);
  const monthly = readPounds(monthlyText, true);
  const rate = readRate(rateText);
  const planEnd = `${addMonths(today().slice(0, 7), PLAN_MONTHS)}-01`;
  return (
    <FieldSheet
      {...sheet}
      title="Your savings"
      cards={[
        {
          title: 'Money',
          fields: [
            {
              id: 'saver-available',
              label: 'Ready to pay in',
              unit: HOME_CURRENCY,
              value: availableText,
              error: available.error,
              onChange: setAvailable,
            },
            {
              id: 'saver-monthly',
              label: 'Added each month',
              sub: 'From next month on',
              unit: HOME_CURRENCY,
              value: monthlyText,
              error: monthly.error,
              onChange: setMonthly,
            },
          ],
        },
        {
          title: 'Easy access',
          fields: [
            {
              id: 'easy-rate',
              label: 'Rate (AER)',
              unit: '%',
              value: rateText,
              error: rate.error,
              onChange: setRate,
            },
            choice({
              id: 'easy-kind',
              label: 'Account',
              value: taxFree ? 'isa' : 'savings',
              options: ['savings', 'isa'],
              name: (kind) => (kind === 'isa' ? 'Cash ISA' : 'Savings account'),
              onChange: (kind) => setTaxFree(kind === 'isa'),
            }),
            choice<TaxChoice>({
              id: 'saver-tax',
              label: 'Tax on interest',
              value: tax,
              options: ['none', ...TAX_BANDS],
              name: (band) =>
                band === 'none'
                  ? 'None'
                  : `${savingsTaxRate(band, planEnd) / 100}%, ${BAND_WORDS[band]} rate`,
              onChange: setTax,
            }),
          ],
        },
      ]}
      save={() =>
        api.setSaverMoney({
          available: available.amount ?? 0,
          monthly: monthly.amount ?? 0,
          easyRate: rate.rate ?? '0',
          easyTaxFree: taxFree,
          taxBand: tax === 'none' ? null : tax,
        })
      }
      clear={null}
      changed={saversChanged}
      saved="Savings saved."
    >
      Choose no tax while all your interest stays within your savings allowance. The Tax tab shows
      how much is left.
    </FieldSheet>
  );
}

const DEFAULT_TERM = '12';

/** Adds a regular saver, or changes or removes one. */
export function SaverSheet({
  saver,
  ...sheet
}: SheetProps & { saver: SaversAnswer['savers'][number] | null }) {
  const opened = saver?.opened ?? null;
  const thisMonth = today().slice(0, 7);
  const [texts, setTexts] = useState({
    name: saver?.name ?? '',
    rate: saver?.rate ?? '',
    most: saver === null ? '' : toText(saver.monthlyMax),
    least: saver === null || saver.monthlyMin === 0 ? '' : toText(saver.monthlyMin),
    term: saver === null ? DEFAULT_TERM : String(saver.termMonths),
    ends: opened?.endsOn ?? '',
    balance: opened === null ? '' : toText(opened.balance),
  });
  const [withdrawals, setWithdrawals] = useState(saver?.withdrawals ?? true);
  const [open, setOpen] = useState(opened !== null);
  const [paid, setPaid] = useState(opened?.paidMonth === thisMonth);
  const type = (field: keyof typeof texts) => (text: string) =>
    setTexts((now) => ({ ...now, [field]: text }));

  const name = texts.name.trim();
  const rate = readRate(texts.rate);
  const most = readPounds(texts.most);
  const least = readPounds(texts.least, true);
  const balance = readPounds(texts.balance, true);
  const term = /^\d+$/.test(texts.term) ? Number(texts.term) : 0;
  const save = () => {
    const input = {
      name,
      rate: rate.rate ?? '0',
      monthlyMax: most.amount ?? 0,
      monthlyMin: least.amount ?? 0,
      withdrawals,
      // Hidden while it is open, so what was typed before may be wrong.
      termMonths: open ? (saver?.termMonths ?? Number(DEFAULT_TERM)) : term,
      opened: open
        ? {
            endsOn: texts.ends,
            balance: balance.amount ?? 0,
            paidMonth: paid ? thisMonth : null,
          }
        : null,
    };
    return saver === null ? api.addSaver(input) : api.changeSaver(saver.id, input);
  };
  const whileOpen: SheetField[] = [
    {
      id: 'saver-ends',
      kind: 'day',
      label: 'Ends on',
      value: texts.ends,
      error: texts.ends === '' ? 'Enter a date' : null,
      onChange: type('ends'),
    },
    {
      id: 'saver-balance',
      label: 'In it now',
      unit: HOME_CURRENCY,
      value: texts.balance,
      error: balance.error,
      onChange: type('balance'),
    },
    choice({
      id: 'saver-paid',
      label: `Payment for ${monthText(thisMonth)}`,
      value: paid ? 'yes' : 'no',
      options: ['no', 'yes'],
      name: (made) => (made === 'yes' ? 'Made' : 'Still to make'),
      onChange: (made) => setPaid(made === 'yes'),
    }),
  ];
  const beforeOpen: SheetField = {
    id: 'saver-term',
    label: 'Lasts',
    unit: 'months',
    value: texts.term,
    error: term < 1 || term > MAX_TERM_MONTHS ? `Enter 1 to ${MAX_TERM_MONTHS} months` : null,
    onChange: type('term'),
  };
  return (
    <FieldSheet
      {...sheet}
      title={saver === null ? 'Add saver' : 'Edit saver'}
      cards={[
        {
          title: 'Saver',
          fields: [
            {
              id: 'saver-name',
              kind: 'text',
              label: 'Name',
              placeholder: 'Bank or society',
              maxLength: MAX_ACCOUNT_NAME,
              value: texts.name,
              error: name === '' ? 'Enter a name' : null,
              onChange: type('name'),
            },
            {
              id: 'saver-rate',
              label: 'Rate (AER)',
              unit: '%',
              value: texts.rate,
              error: rate.error,
              onChange: type('rate'),
            },
            {
              id: 'saver-most',
              label: 'Most a month',
              unit: HOME_CURRENCY,
              value: texts.most,
              error: most.error ?? (most.amount === 0 ? 'Enter an amount above zero' : null),
              onChange: type('most'),
            },
            {
              id: 'saver-least',
              label: 'Least a month',
              sub: 'Empty when you can skip months',
              unit: HOME_CURRENCY,
              placeholder: 'None',
              value: texts.least,
              error:
                least.error ??
                ((least.amount ?? 0) > (most.amount ?? Infinity)
                  ? 'The least cannot be more than the most'
                  : null),
              onChange: type('least'),
            },
            choice({
              id: 'saver-withdrawals',
              label: 'Take money out early',
              value: withdrawals ? 'yes' : 'no',
              options: ['yes', 'no'],
              name: (allowed) => (allowed === 'yes' ? 'Allowed' : 'Not allowed'),
              onChange: (allowed) => setWithdrawals(allowed === 'yes'),
            }),
          ],
        },
        {
          title: 'Yours',
          fields: [
            choice({
              id: 'saver-open',
              label: 'Open',
              value: open ? 'yes' : 'no',
              options: ['no', 'yes'],
              name: (have) => (have === 'yes' ? 'I have it' : 'I could open it'),
              onChange: (have) => setOpen(have === 'yes'),
            }),
            ...(open ? whileOpen : [beforeOpen]),
          ],
        },
      ]}
      save={save}
      clear={
        saver === null
          ? null
          : {
              words: 'Remove this saver',
              run: () => api.deleteSaver(saver.id),
              done: 'Saver removed.',
            }
      }
      changed={saversChanged}
      saved="Saver saved."
    />
  );
}
