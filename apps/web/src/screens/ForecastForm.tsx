import {
  accountGroupOf,
  addedFor,
  ForecastInput,
  FULL_STATE_PENSION,
  HOME_CURRENCY,
  isInPaidTotal,
  MAX_FORECAST_GROWTH,
  MAX_FORECAST_SWING,
  PENSION_AGE,
  statePensionAgeOf,
  taxYearOf,
  type PaidHistory,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api/client';
import { forecastChanged, paidQuery } from '../api/queries';
import { today } from '../components/dates';
import {
  choice,
  FieldSheet,
  type SheetField,
  type SheetProps,
  type TypedField,
} from '../components/FieldSheet';
import { amountToInputText, formatAmount } from '../components/money';
import { dayError, readPounds, readRateUpTo } from './amount-text';

const toText = (amount: number) => amountToInputText(amount, HOME_CURRENCY);

/** What a new plan starts with. docs/forecast.md says where the figures come from. */
const START = {
  bornOn: '',
  stopAge: '',
  untilAge: '95',
  spending: '',
  pensionMonthly: '',
  otherMonthly: '',
  statePension: toText(FULL_STATE_PENSION),
  statePensionAge: '',
  pensionAge: String(PENSION_AGE),
  growth: '4',
  swing: '15',
};
type Field = keyof typeof START;

const TAX_PLACES = { uk: 'Outside Scotland', scotland: 'Scotland' };

const textsOf = (plan: ForecastInput): typeof START => ({
  bornOn: plan.bornOn,
  stopAge: String(plan.stopAge),
  untilAge: String(plan.untilAge),
  spending: toText(plan.spending),
  pensionMonthly: toText(plan.pensionMonthly),
  otherMonthly: toText(plan.otherMonthly),
  statePension: toText(plan.statePension),
  statePensionAge: String(plan.statePensionAge),
  pensionAge: String(plan.pensionAge),
  growth: plan.growth,
  swing: plan.swing,
});

function readAge(text: string): { age: number | null; error: string | null } {
  const read = /^\d+$/.test(text.trim())
    ? ForecastInput.shape.stopAge.safeParse(Number(text))
    : null;
  return read?.success === true
    ? { age: read.data, error: null }
    : { age: null, error: 'Enter an age from 18 to 110' };
}

/** What was paid in each month of the last whole tax year, by where it went. */
function monthlyPaid(history: PaidHistory) {
  const paid = { pension: 0, other: 0 };
  for (const account of history.accounts.filter(isInPaidTotal)) {
    const year = account.years.find((y) => y.year === taxYearOf(today()) - 1);
    if (year === undefined) continue;
    const pot = accountGroupOf(account.type) === 'pensions' ? 'pension' : 'other';
    paid[pot] += Math.round((year.own + addedFor(year)) / 12);
  }
  return paid;
}

interface ForecastSheetProps extends SheetProps {
  plan: ForecastInput | null;
}

/** When to stop, what to spend, and what the futures are made of. */
export function ForecastSheet({ plan, ...sheet }: ForecastSheetProps) {
  const [texts, setTexts] = useState(plan === null ? START : textsOf(plan));
  const [countSavings, setSavings] = useState(plan?.countSavings ?? true);
  const [countCrypto, setCrypto] = useState(plan?.countCrypto ?? false);
  const [scottishTax, setScottish] = useState(plan?.scottishTax ?? false);
  const history = useQuery(paidQuery).data;
  const paid = history === undefined ? null : monthlyPaid(history);

  const born = dayError(texts.bornOn, today());
  const stop = readAge(texts.stopAge);
  const until = readAge(texts.untilAge);
  const spending = readPounds(texts.spending);
  const pension = readPounds(texts.pensionMonthly, true);
  const other = readPounds(texts.otherMonthly, true);
  const state = readPounds(texts.statePension, true);
  // Known from the birth date, so it only has to be typed to change it.
  const usualStateAge = born === null ? statePensionAgeOf(texts.bornOn) : null;
  const stateAge =
    texts.statePensionAge === ''
      ? { age: usualStateAge, error: null }
      : readAge(texts.statePensionAge);
  const pensionAge = readAge(texts.pensionAge);
  const growth = readRateUpTo(texts.growth, MAX_FORECAST_GROWTH);
  const swing = readRateUpTo(texts.swing, MAX_FORECAST_SWING);
  const errors: Record<Field, string | null> = {
    bornOn: born,
    stopAge: stop.error,
    untilAge:
      until.error ??
      ((stop.age ?? 0) >= (until.age ?? 0) ? 'This has to be after you stop work' : null),
    spending: spending.error,
    pensionMonthly: pension.error,
    otherMonthly: other.error,
    statePension: state.error,
    statePensionAge: stateAge.error,
    pensionAge: pensionAge.error,
    growth: growth.error,
    swing: swing.error,
  };
  const save = () =>
    api.setForecast(
      ForecastInput.parse({
        bornOn: texts.bornOn,
        stopAge: stop.age,
        untilAge: until.age,
        spending: spending.amount,
        pensionMonthly: pension.amount,
        otherMonthly: other.amount,
        statePension: state.amount,
        statePensionAge: stateAge.age,
        pensionAge: pensionAge.age,
        growth: growth.rate,
        swing: swing.rate,
        countSavings,
        countCrypto,
        scottishTax,
      }),
    );
  const typed = (field: Field, label: string, more: Partial<TypedField> = {}): SheetField => ({
    label,
    ...more,
    id: `forecast-${field}`,
    value: texts[field],
    error: errors[field],
    onChange: (text) => setTexts((now) => ({ ...now, [field]: text })),
  });
  const pounds = (field: Field, label: string, sub?: string) =>
    typed(field, label, { sub, unit: HOME_CURRENCY });
  const age = (field: Field, label: string, placeholder = '0') =>
    typed(field, label, { placeholder });
  const counted = (
    id: string,
    label: string,
    value: boolean,
    onChange: (counts: boolean) => void,
    sub?: string,
  ) =>
    choice({
      id,
      label,
      sub,
      value: value ? 'yes' : 'no',
      options: ['yes', 'no'],
      name: (yes) => (yes === 'yes' ? 'Counted' : 'Left out'),
      onChange: (yes) => onChange(yes === 'yes'),
    });
  const lastYear = (amount: number | undefined, otherwise: string) =>
    `A month, ${amount === undefined || amount === 0 ? otherwise : `${formatAmount(amount, HOME_CURRENCY)} last tax year`}`;
  return (
    <FieldSheet
      {...sheet}
      title="Your plan"
      cards={[
        {
          title: 'You',
          fields: [
            typed('bornOn', 'Born on', { kind: 'past' }),
            age('stopAge', 'Stop work at age', '60'),
            age('untilAge', 'Money lasts to age'),
          ],
        },
        {
          title: 'Money, as prices are today',
          fields: [
            pounds('spending', 'Spending a year', 'After you stop work, after tax'),
            pounds(
              'pensionMonthly',
              'Into pensions',
              lastYear(paid?.pension, 'with employer and tax relief'),
            ),
            pounds('otherMonthly', 'Into the rest', lastYear(paid?.other, 'ISAs and others')),
          ],
        },
      ]}
      folded={{
        label: 'Assumptions',
        sub: 'State Pension, growth, tax and what counts',
        cards: [
          {
            title: 'Pensions',
            fields: [
              pounds('statePension', 'State Pension', 'A year, in full unless you change it'),
              age('statePensionAge', 'State Pension from age', String(usualStateAge ?? 68)),
              age('pensionAge', 'Your pensions open at age'),
            ],
          },
          {
            title: 'Growth of investments',
            fields: [
              typed('growth', 'Above inflation', { sub: 'A year, before fees', unit: '%' }),
              typed('swing', 'Swing in a year', {
                sub: 'How far a usual year is from that',
                unit: '%',
              }),
            ],
          },
          {
            title: 'Tax, and what counts',
            fields: [
              choice({
                id: 'forecast-tax',
                label: 'Income Tax',
                value: scottishTax ? 'scotland' : 'uk',
                options: ['uk', 'scotland'],
                name: (place) => TAX_PLACES[place],
                onChange: (place) => setScottish(place === 'scotland'),
              }),
              counted('forecast-savings', 'Savings accounts', countSavings, setSavings),
              counted(
                'forecast-crypto',
                'Crypto',
                countCrypto,
                setCrypto,
                'It would grow and swing like the rest',
              ),
            ],
          },
        ],
      }}
      save={save}
      clear={null}
      changed={forecastChanged}
      saved="Plan saved."
    />
  );
}
