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
import { api, problemText } from '../api/client';
import { saversChanged } from '../api/queries';
import { Card, Rows, SelectRow } from '../components/Card';
import { monthText, today } from '../components/dates';
import { AmountRow, DateRow, FieldProblems, FieldRow, problemsOf } from '../components/FieldRow';
import { amountToInputText } from '../components/money';
import { SaveRow } from '../components/SaveRow';
import { Sheet } from '../components/Sheet';
import { useSubmit } from '../components/useSubmit';
import { readAmount, readRate } from './amount-text';

interface SheetProps {
  onClose: () => void;
  onDone: (message: string) => void;
}

const toText = (amount: number) => amountToInputText(amount, HOME_CURRENCY);

/** An amount of zero or more. An empty field is zero when `optional`. */
function readPounds(text: string, optional = false) {
  if (optional && text.trim() === '') return { amount: 0, error: null };
  const read = readAmount(text, HOME_CURRENCY);
  return read.amount !== null && read.amount < 0
    ? { amount: null, error: 'Enter zero or more' }
    : read;
}

type TaxChoice = TaxBand | 'none';
const BAND_WORDS: Record<TaxBand, string> = {
  basic: 'basic',
  higher: 'higher',
  additional: 'additional',
};

/** What there is to save, and what it earns while it waits. */
export function SaverMoneySheet({
  money,
  onClose,
  onDone,
}: SheetProps & { money: SaversAnswer['money'] }) {
  const [availableText, setAvailable] = useState(money === null ? '' : toText(money.available));
  const [monthlyText, setMonthly] = useState(money === null ? '' : toText(money.monthly));
  const [rateText, setRate] = useState(money?.easyRate ?? '');
  const [taxFree, setTaxFree] = useState(money?.easyTaxFree ?? false);
  const [tax, setTax] = useState<TaxChoice>(money?.taxBand ?? 'none');
  const available = readPounds(availableText);
  const monthly = readPounds(monthlyText, true);
  const rate = readRate(rateText);
  const form = useSubmit(problemText, () => {
    if (available.amount === null) return 'saver-available';
    if (monthly.amount === null) return 'saver-monthly';
    if (rate.rate === null) return 'easy-rate';
    const input = {
      available: available.amount,
      monthly: monthly.amount,
      easyRate: rate.rate,
      easyTaxFree: taxFree,
      taxBand: tax === 'none' ? null : tax,
    };
    return async () => {
      await api.setSaverMoney(input);
      await saversChanged();
      onDone('Savings saved.');
    };
  });
  const shown = (error: string | null) => (form.attempted ? error : null);
  const planEnd = `${addMonths(today().slice(0, 7), PLAN_MONTHS)}-01`;
  return (
    <Sheet title="Your savings" busy={form.busy} onClose={onClose}>
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        <Card id="saver-money-fields" title="Money">
          <Rows>
            <AmountRow
              id="saver-available"
              label="Ready to pay in"
              unit={HOME_CURRENCY}
              value={availableText}
              error={shown(available.error)}
              onChange={setAvailable}
            />
            <AmountRow
              id="saver-monthly"
              label="Added each month"
              sub="From next month on"
              unit={HOME_CURRENCY}
              value={monthlyText}
              error={shown(monthly.error)}
              onChange={setMonthly}
            />
          </Rows>
        </Card>
        <Card id="easy-access" title="Easy access">
          <Rows>
            <AmountRow
              id="easy-rate"
              label="Rate (AER)"
              unit="%"
              value={rateText}
              error={shown(rate.error)}
              onChange={setRate}
            />
            <SelectRow
              id="easy-kind"
              label="Account"
              value={taxFree ? 'isa' : 'savings'}
              options={['savings', 'isa']}
              name={(kind) => (kind === 'isa' ? 'Cash ISA' : 'Savings account')}
              onChange={(kind) => setTaxFree(kind === 'isa')}
            />
            <SelectRow
              id="saver-tax"
              label="Tax on interest"
              value={tax}
              options={['none', ...TAX_BANDS]}
              name={(band) =>
                band === 'none'
                  ? 'None'
                  : `${savingsTaxRate(band, planEnd) / 100}%, ${BAND_WORDS[band]} rate`
              }
              onChange={setTax}
            />
          </Rows>
        </Card>
        <FieldProblems
          problems={problemsOf([
            { id: 'saver-available', value: availableText, error: shown(available.error) },
            { id: 'saver-monthly', value: monthlyText, error: shown(monthly.error) },
            { id: 'easy-rate', value: rateText, error: shown(rate.error) },
          ])}
        />
        <p className="text-meta">
          Choose no tax while all your interest stays within your savings allowance. Allowances
          shows how much is left.
        </p>
        <SaveRow form={form} />
      </form>
    </Sheet>
  );
}

const DEFAULT_TERM = '12';

/** Adds a regular saver, or changes or removes one. */
export function SaverSheet({
  saver,
  onClose,
  onDone,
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
  const fields = [
    { id: 'saver-name', value: texts.name, error: name === '' ? 'Enter a name' : null },
    { id: 'saver-rate', value: texts.rate, error: rate.error },
    {
      id: 'saver-most',
      value: texts.most,
      error: most.error ?? (most.amount === 0 ? 'Enter an amount above zero' : null),
    },
    {
      id: 'saver-least',
      value: texts.least,
      error:
        least.error ??
        ((least.amount ?? 0) > (most.amount ?? Infinity)
          ? 'The least cannot be more than the most'
          : null),
    },
    ...(open
      ? [
          { id: 'saver-ends', value: texts.ends, error: texts.ends === '' ? 'Enter a date' : null },
          { id: 'saver-balance', value: texts.balance, error: balance.error },
        ]
      : [
          {
            id: 'saver-term',
            value: texts.term,
            error:
              term < 1 || term > MAX_TERM_MONTHS ? `Enter 1 to ${MAX_TERM_MONTHS} months` : null,
          },
        ]),
  ];
  const form = useSubmit(problemText, () => {
    const wrong = fields.find((f) => f.error !== null);
    if (wrong !== undefined) return wrong.id;
    if (rate.rate === null || most.amount === null) return null;
    const input = {
      name,
      rate: rate.rate,
      monthlyMax: most.amount,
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
    return async () => {
      await (saver === null ? api.addSaver(input) : api.changeSaver(saver.id, input));
      await saversChanged();
      onDone('Saver saved.');
    };
  });
  const problems = form.attempted ? fields : [];
  const errorOf = (id: string) => problems.find((f) => f.id === id)?.error ?? null;
  return (
    <Sheet title={saver === null ? 'Add saver' : 'Edit saver'} busy={form.busy} onClose={onClose}>
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        <Card id="saver-fields" title="Saver">
          <Rows>
            <FieldRow
              id="saver-name"
              name="saver-name"
              label="Name"
              placeholder="Bank or society"
              maxLength={MAX_ACCOUNT_NAME}
              autoComplete="off"
              value={texts.name}
              error={errorOf('saver-name')}
              onChange={(event) => type('name')(event.target.value)}
            />
            <AmountRow
              id="saver-rate"
              label="Rate (AER)"
              unit="%"
              value={texts.rate}
              error={errorOf('saver-rate')}
              onChange={type('rate')}
            />
            <AmountRow
              id="saver-most"
              label="Most a month"
              unit={HOME_CURRENCY}
              value={texts.most}
              error={errorOf('saver-most')}
              onChange={type('most')}
            />
            <AmountRow
              id="saver-least"
              label="Least a month"
              sub="Empty when you can skip months"
              unit={HOME_CURRENCY}
              placeholder="None"
              value={texts.least}
              error={errorOf('saver-least')}
              onChange={type('least')}
            />
            <SelectRow
              id="saver-withdrawals"
              label="Take money out early"
              value={withdrawals ? 'yes' : 'no'}
              options={['yes', 'no']}
              name={(choice) => (choice === 'yes' ? 'Allowed' : 'Not allowed')}
              onChange={(choice) => setWithdrawals(choice === 'yes')}
            />
          </Rows>
        </Card>
        <Card id="saver-state" title="Yours">
          <Rows>
            <SelectRow
              id="saver-open"
              label="Open"
              value={open ? 'yes' : 'no'}
              options={['no', 'yes']}
              name={(choice) => (choice === 'yes' ? 'I have it' : 'I could open it')}
              onChange={(choice) => setOpen(choice === 'yes')}
            />
            {open ? (
              <>
                <DateRow
                  id="saver-ends"
                  label="Ends on"
                  ahead
                  value={texts.ends}
                  error={errorOf('saver-ends')}
                  onChange={type('ends')}
                />
                <AmountRow
                  id="saver-balance"
                  label="In it now"
                  unit={HOME_CURRENCY}
                  value={texts.balance}
                  error={errorOf('saver-balance')}
                  onChange={type('balance')}
                />
                <SelectRow
                  id="saver-paid"
                  label={`Payment for ${monthText(thisMonth)}`}
                  value={paid ? 'yes' : 'no'}
                  options={['no', 'yes']}
                  name={(choice) => (choice === 'yes' ? 'Made' : 'Still to make')}
                  onChange={(choice) => setPaid(choice === 'yes')}
                />
              </>
            ) : (
              <AmountRow
                id="saver-term"
                label="Lasts"
                unit="months"
                value={texts.term}
                error={errorOf('saver-term')}
                onChange={type('term')}
              />
            )}
          </Rows>
        </Card>
        <FieldProblems problems={problemsOf(problems)} />
        <SaveRow form={form} />
        {saver === null ? null : (
          <button
            type="button"
            className="button button--block button--secondary"
            disabled={form.busy}
            onClick={() =>
              form.run(async () => {
                await api.deleteSaver(saver.id);
                await saversChanged();
                onDone('Saver removed.');
              })
            }
          >
            Remove this saver
          </button>
        )}
      </form>
    </Sheet>
  );
}
