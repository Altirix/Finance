import { monthsBefore, type Growth, type GrowthSummary, type WorthPoint } from '@finance/core';
import { useState } from 'react';
import { Card, Row, Rows } from '../components/Card';
import { dayText, today } from '../components/dates';
import { HistoryChart } from '../components/HistoryChart';
import { formatAmount, formatChange, formatPercent } from '../components/money';
import { Figure, MoneyRow } from '../components/MoneyRow';
import { Segments } from '../components/Segments';
import '../styles/growth.css';

const PERIODS = {
  month: { short: '1M', name: '1 month', months: 1 },
  quarter: { short: '3M', name: '3 months', months: 3 },
  year: { short: '1Y', name: '1 year', months: 12 },
  all: { short: 'All', name: 'All time', months: null },
} as const;
type Period = keyof typeof PERIODS;
const PERIOD_IDS = Object.keys(PERIODS) as Period[];

const VIEWS = { growth: 'Growth', value: 'Value', worth: 'Net worth' } as const;
type View = keyof typeof VIEWS;
const VIEW_IDS = Object.keys(VIEWS) as View[];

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

/** Net worth, with a dashed line of what is owned above it when something is owed. */
function worthLines(worth: readonly WorthPoint[]) {
  const owes = worth.some((p) => p.owed > 0);
  return {
    points: worth.map(({ date, owned, owed }) => ({
      date,
      value: owned - owed,
      ...(owes ? { base: owned } : {}),
    })),
    ...(owes ? { baseName: 'You own', gapName: 'Debts' } : {}),
  };
}

interface GrowthChartProps extends PeriodPickerProps {
  growth: Growth;
  currency: string;
  /** Everything owned and owed, for one more view. */
  worth?: readonly WorthPoint[] | undefined;
  /** The growth of another period is still on screen while this one loads. */
  stale: boolean;
}

/** The growth of the period as a sum and a chart, with the row that picks the period. */
export function GrowthChart(props: GrowthChartProps) {
  const { growth, currency, stale, worth = [] } = props;
  const [view, setView] = useState<View>('growth');
  const { summary, points } = growth;
  return (
    <section className="growth" aria-labelledby="growth-title">
      <div className="growth__head">
        <h2 id="growth-title" className="text-meta text-caps growth__title">
          Growth
        </h2>
        <p className="growth__sum">
          <Change amount={summary.gain} currency={currency} returned={summary.returned} />
        </p>
      </div>
      <PeriodPicker period={props.period} onPeriod={props.onPeriod} />
      <div className={stale ? 'history-chart__stale' : undefined} aria-busy={stale}>
        {points.length < 2 ? (
          <p className="empty-line">
            {props.period === 'all'
              ? 'The chart starts with the second value.'
              : 'No new value was recorded in this time.'}
          </p>
        ) : (
          <HistoryChart
            label={`${VIEWS[view]} over time`}
            currency={currency}
            {...(view === 'worth'
              ? worthLines(worth)
              : view === 'growth'
                ? {
                    points: points.map((p) => ({ date: p.date, value: p.value - p.added })),
                    signed: true,
                  }
                : {
                    points: points.map((p) => ({ date: p.date, value: p.value, base: p.added })),
                    baseName: 'Without growth',
                  })}
            action={
              <Segments
                label="Shown in the chart"
                value={view}
                options={worth.length > 1 ? VIEW_IDS : VIEW_IDS.filter((id) => id !== 'worth')}
                text={(option) => VIEWS[option]}
                onChange={setView}
              />
            }
          />
        )}
      </div>
    </section>
  );
}

/** Where the value comes from, line by line: what was there, what was paid in, what was earned. */
export function GrowthDetails({ summary, currency }: { summary: GrowthSummary; currency: string }) {
  const { income, costs } = summary;
  return (
    <Card id="growth-details" title="How it grew">
      <Rows>
        <MoneyRow
          label="Starting value"
          sub={dayText(summary.from)}
          amount={summary.start}
          currency={currency}
        />
        <MoneyRow
          label={summary.paidIn < 0 ? 'Taken out' : 'Paid in'}
          amount={Math.abs(summary.paidIn)}
          currency={currency}
        />
        {summary.bonus === 0 ? null : (
          <MoneyRow label="Government bonus" amount={summary.bonus} currency={currency} />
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
        >
          <Figure>
            <Change amount={summary.gain} currency={currency} />
          </Figure>
        </Row>
        <MoneyRow
          label="Value"
          sub={dayText(summary.to)}
          amount={summary.value}
          currency={currency}
        />
        {summary.returned === null ? null : (
          <Row label="Return" sub="Whatever was paid in, and when">
            <Figure>{formatPercent(summary.returned)}</Figure>
          </Row>
        )}
        {summary.yearly === null ? null : (
          <Row label="Return per year">
            <Figure>{formatPercent(summary.yearly)}</Figure>
          </Row>
        )}
      </Rows>
    </Card>
  );
}
