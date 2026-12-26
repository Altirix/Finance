import {
  HOME_CURRENCY,
  holdsMoney,
  monthsBefore,
  tracksGrowth,
  type Account,
  type Growth,
  type GrowthSummary,
  type PastValues,
  type TotalGrowth,
  type WorthPoint,
} from '@finance/core';
import { useState, type ReactNode } from 'react';
import { Link } from '../app/router';
import { Card, PlainRows, Row, Rows, SectionLabel } from '../components/Card';
import { dayText, today } from '../components/dates';
import { HistoryChart } from '../components/HistoryChart';
import { ChartIcon } from '../components/icons';
import { formatAmount, formatChange, formatPercent } from '../components/money';
import { RowFigures } from '../components/RowFigures';
import { Segments } from '../components/Segments';
import { listNames } from '../components/words';
import '../styles/growth.css';

const PERIODS = {
  month: { short: '1M', name: '1 month', months: 1 },
  quarter: { short: '3M', name: '3 months', months: 3 },
  year: { short: '1Y', name: '1 year', months: 12 },
  all: { short: 'All', name: 'All time', months: null },
} as const;
export type Period = keyof typeof PERIODS;
const PERIOD_IDS = Object.keys(PERIODS) as Period[];

/** A gain in green or a loss in red, always with its sign: "+£ 120.00 +3.2%". */
export function Change(props: { amount: number; currency: string; returned?: number | null }) {
  const { amount, currency, returned = null } = props;
  return (
    <span className="change" data-change={amount > 0 ? 'gain' : amount < 0 ? 'loss' : undefined}>
      {formatChange(amount, currency)}
      {returned === null ? null : ` ${formatPercent(returned)}`}
    </span>
  );
}

/** The chosen period, and the day it starts from for the request. */
export function usePeriod() {
  const [period, setPeriod] = useState<Period>('all');
  const { months } = PERIODS[period];
  return { period, setPeriod, from: months === null ? null : monthsBefore(today(), months) };
}

interface PeriodPickerProps {
  period: Period;
  onPeriod: (period: Period) => void;
}

export function PeriodPicker({ period, onPeriod }: PeriodPickerProps) {
  return (
    <Segments
      label="Period"
      value={period}
      options={PERIOD_IDS}
      text={(option) => PERIODS[option].short}
      name={(option) => PERIODS[option].name}
      onChange={onPeriod}
    />
  );
}

/** The growth alone, for a chart: the value less everything that was paid in. */
export const growthLine = ({ points }: Growth) => ({
  points: points.map((p) => ({ date: p.date, value: p.value - p.added })),
  signed: true,
});

/** In place of a chart with nothing to draw. */
export function NoChart({ period }: { period: Period }) {
  return (
    <p className="empty-line">
      {period === 'all'
        ? 'The chart starts with the second value.'
        : 'No new value was recorded in this time.'}
    </p>
  );
}

/** Under the chart of an account: which of its values were not read, and what they lack. */
export function PastNote({ past }: { past: PastValues | null }) {
  if (past === null) return null;
  const { accountId, from, until, unpriced, estimated, withoutCash } = past;
  if (from === null) {
    return unpriced.length === 0 ? null : (
      <p className="empty-line">
        The past waits for daily prices of {listNames(unpriced)}. They can take a few days. If they
        do not come, choose them under <Link to={`/accounts/${accountId}/prices`}>Prices</Link>.
      </p>
    );
  }
  return (
    <p className="empty-line">
      Values before {dayText(until)} are worked out from orders, payments and daily prices.
      {estimated.length === 0
        ? null
        : ` They are an estimate: the orders of ${listNames(estimated)} do not add up to what you hold.`}
      {withoutCash ? ' The cash of those days is not known, so it is left out.' : null}
      {unpriced.length === 0 ? null : (
        <>
          {' '}
          Days with {listNames(unpriced)} are missing, because there is no price. Choose one under{' '}
          <Link to={`/accounts/${accountId}/prices`}>Prices</Link>.
        </>
      )}
    </p>
  );
}

/** Under a chart of several accounts: whose past values were not read. */
export function PastNotes(props: { past: readonly PastValues[]; accounts: readonly Account[] }) {
  const made = props.past.filter((p) => p.from !== null);
  const namesOf = (some: readonly PastValues[]) =>
    listNames(
      props.accounts.filter((a) => some.some((p) => p.accountId === a.id)).map((a) => a.name),
    );
  const rough = made.filter((p) => p.estimated.length > 0);
  if (made.length === 0) return null;
  return (
    <p className="empty-line">
      Before the first read of {namesOf(made)}, values are worked out from orders and daily prices.
      {rough.length === 0 ? null : ` Those of ${namesOf(rough)} are an estimate.`}
    </p>
  );
}

interface PeriodChartProps extends PeriodPickerProps {
  id: string;
  title: string;
  /** The figure of the whole period, at the end of the title's line. */
  amount?: ReactNode;
  /** The figures of another period are still on screen while this one loads. */
  stale: boolean;
  children: ReactNode;
}

/** A chart under its name, with the period to pick. */
function PeriodChart({ id, title, amount, stale, children, ...picker }: PeriodChartProps) {
  return (
    <section className="growth" aria-labelledby={id}>
      <SectionLabel
        id={id}
        action={amount === undefined ? undefined : <span className="text-amount">{amount}</span>}
      >
        {title}
      </SectionLabel>
      <PeriodPicker {...picker} />
      <div className={stale ? 'history-chart__stale' : undefined} aria-busy={stale}>
        {children}
      </div>
    </section>
  );
}

interface GrowthChartProps extends PeriodPickerProps {
  growth: Growth;
  past: PastValues | null;
  currency: string;
  stale: boolean;
}

/** The growth of a period as a sum and a chart. What it is made of is on How it grew. */
export function GrowthChart({ growth, past, currency, ...rest }: GrowthChartProps) {
  const { summary, points } = growth;
  return (
    <PeriodChart
      {...rest}
      id="growth-title"
      title="Growth"
      amount={<Change amount={summary.gain} currency={currency} returned={summary.returned} />}
    >
      {points.length < 2 ? (
        <NoChart period={rest.period} />
      ) : (
        <HistoryChart label="Growth over time" currency={currency} {...growthLine(growth)} />
      )}
      <PastNote past={past} />
    </PeriodChart>
  );
}

/** The total on each day it changed, and today: a value counts until there is a newer one. */
function worthToToday(worth: readonly WorthPoint[]) {
  const points = worth.map(({ date, owned, owed }) => ({ date, value: owned - owed }));
  const last = points.at(-1);
  return last === undefined || last.date >= today()
    ? points
    : [...points, { ...last, date: today() }];
}

interface WorthChartProps extends PeriodPickerProps {
  title: string;
  worth: readonly WorthPoint[];
  stale: boolean;
  /** What to say under the chart. */
  note: ReactNode;
}

/** What everything together was worth over a period, bank accounts, homes and debts too. */
export function WorthChart({ worth, note, ...rest }: WorthChartProps) {
  const points = worthToToday(worth);
  return points.length < 2 ? (
    <p className="empty-line">The chart starts the day after the first value.</p>
  ) : (
    <PeriodChart {...rest} id="worth-title">
      <HistoryChart label={rest.title} currency={HOME_CURRENCY} points={points} />
      {note}
    </PeriodChart>
  );
}

/** Where How it grew is, for one account when `account` is given. */
export const howItGrewPath = (account?: string) =>
  `/overview/growth${account === undefined ? '' : `?account=${account}`}`;

interface HowItGrewRowProps {
  account?: string;
  /** The growth to show in the row, where no chart above it does. */
  summary?: GrowthSummary;
}

/** The way to everything about the growth of all accounts, or of one. */
export function HowItGrewRow({ account, summary }: HowItGrewRowProps) {
  return (
    <PlainRows>
      <Row
        to={howItGrewPath(account)}
        Icon={ChartIcon}
        label="How it grew"
        sub={
          summary === undefined
            ? 'Paid in, return and the index beside it'
            : `Growth since ${dayText(summary.from)}`
        }
        value={
          summary === undefined ? undefined : (
            <RowFigures
              value={<Change amount={summary.gain} currency={HOME_CURRENCY} />}
              change={summary.returned === null ? undefined : formatPercent(summary.returned)}
            />
          )
        }
      />
    </PlainRows>
  );
}

/** For `About`: what growth leaves out, and the accounts whose payments are not known. */
export function GrowthNotes(props: {
  accounts: readonly Account[];
  growth: TotalGrowth | undefined;
}) {
  const { accounts, growth } = props;
  const silent = new Set(
    growth?.accounts.filter(({ summary: s }) => !s.hasPayments && s.gain !== 0).map((a) => a.id),
  );
  const names = accounts.filter((a) => silent.has(a.id)).map((a) => a.name);
  return (
    <>
      {accounts.every((a) => tracksGrowth(a.type)) ? null : (
        <p>
          {accounts.every((a) => holdsMoney(a.type))
            ? 'Growth leaves out bank and savings accounts.'
            : 'Growth leaves out bank and savings accounts, what else you own, and debts.'}
        </p>
      )}
      {names.length === 0 ? null : (
        <p>
          No payments are recorded for {listNames(names)}, so every change in value counts as
          growth.
        </p>
      )}
    </>
  );
}

/** Where the value comes from, line by line: what was there, what was paid in, what was earned. */
export function GrowthDetails({ summary, currency }: { summary: GrowthSummary; currency: string }) {
  const { income, costs } = summary;
  return (
    <Card id="growth-details" title="Where it comes from">
      <Rows>
        <Row
          label="Starting value"
          sub={dayText(summary.from)}
          value={formatAmount(summary.start, currency)}
        />
        <Row
          label={summary.paidIn < 0 ? 'Taken out' : 'Paid in'}
          value={formatAmount(Math.abs(summary.paidIn), currency)}
        />
        {summary.bonus === 0 ? null : (
          <Row label="Government bonus" value={formatAmount(summary.bonus, currency)} />
        )}
        <Row
          label="Growth"
          sub={
            income === 0 && costs === 0
              ? undefined
              : [
                  ...(income === 0
                    ? []
                    : [`${formatAmount(income, currency)} dividends, interest`]),
                  ...(costs === 0 ? [] : [`${formatAmount(costs, currency)} fees, taxes`]),
                ].join(' · ')
          }
          value={<Change amount={summary.gain} currency={currency} />}
        />
        <Row
          label="Value"
          sub={dayText(summary.to)}
          value={formatAmount(summary.value, currency)}
        />
        {summary.returned === null ? null : (
          <Row
            label="Return"
            sub="Whatever was paid in, and when"
            value={formatPercent(summary.returned)}
          />
        )}
        {summary.yearly === null ? null : (
          <Row label="Return per year" value={formatPercent(summary.yearly)} />
        )}
      </Rows>
    </Card>
  );
}
