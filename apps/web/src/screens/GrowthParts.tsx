import {
  holdsMoney,
  monthsBefore,
  tracksGrowth,
  type Account,
  type Growth,
  type GrowthSummary,
  type TotalGrowth,
} from '@finance/core';
import { useState } from 'react';
import { Card, PlainRows, Row, Rows, SectionLabel } from '../components/Card';
import { dayText, today } from '../components/dates';
import { HistoryChart } from '../components/HistoryChart';
import { ChartIcon } from '../components/icons';
import { formatAmount, formatChange, formatPercent } from '../components/money';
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

interface GrowthChartProps extends PeriodPickerProps {
  growth: Growth;
  currency: string;
  /** The growth of another period is still on screen while this one loads. */
  stale: boolean;
}

/** The growth of a period as a sum and a chart. What it is made of is on How it grew. */
export function GrowthChart(props: GrowthChartProps) {
  const { growth, currency, stale } = props;
  const { summary, points } = growth;
  return (
    <section className="growth" aria-labelledby="growth-title">
      <SectionLabel
        id="growth-title"
        action={
          <span className="text-amount">
            <Change amount={summary.gain} currency={currency} returned={summary.returned} />
          </span>
        }
      >
        Growth
      </SectionLabel>
      <PeriodPicker period={props.period} onPeriod={props.onPeriod} />
      <div className={stale ? 'history-chart__stale' : undefined} aria-busy={stale}>
        {points.length < 2 ? (
          <NoChart period={props.period} />
        ) : (
          <HistoryChart label="Growth over time" currency={currency} {...growthLine(growth)} />
        )}
      </div>
    </section>
  );
}

/** Where How it grew is, for one account when `account` is given. */
export const howItGrewPath = (account?: string) =>
  `/overview/growth${account === undefined ? '' : `?account=${account}`}`;

/** The way to everything about the growth of all accounts, or of one. */
export function HowItGrewRow({ account }: { account?: string }) {
  return (
    <PlainRows>
      <Row
        to={howItGrewPath(account)}
        Icon={ChartIcon}
        label="How it grew"
        sub="Paid in, return and the index beside it"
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
