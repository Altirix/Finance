import {
  BENCHMARK_IDS,
  BENCHMARKS,
  HOME_CURRENCY,
  type BenchmarkAnswer,
  type BenchmarkId,
  type ComparisonSummary,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { api, problemText } from '../api/client';
import { accountsChanged, benchmarkQuery } from '../api/queries';
import { AmountHero, Money } from '../components/AmountHero';
import { Beside } from '../components/Beside';
import { Card, LinkRow, List, Row, Rows, SelectRow } from '../components/Card';
import { dayText } from '../components/dates';
import { HistoryChart } from '../components/HistoryChart';
import { Loaded } from '../components/Loaded';
import { formatAmount, formatPercent } from '../components/money';
import { Figure, MoneyRow } from '../components/MoneyRow';
import { Notice } from '../components/Notice';
import { Screen } from '../components/Screen';
import { useTask } from '../components/useTask';
import { listNames } from '../components/words';
import { Change, PeriodPicker, usePeriod } from './GrowthParts';

/** The investments beside an index fund that got the same payments on the same days. */
export function Benchmark() {
  const { period, setPeriod, from } = usePeriod();
  const answer = useQuery(benchmarkQuery(from));
  const change = useTask(problemText);
  const choose = (benchmark: BenchmarkId) =>
    change.run(async () => {
      await api.setBenchmark(benchmark);
      await accountsChanged();
    });
  return (
    <Screen title="Benchmark" backTo="/overview">
      <Loaded query={answer}>
        {(data) => (
          <BenchmarkView
            answer={data}
            from={from}
            stale={answer.isPlaceholderData || change.busy}
            periods={<PeriodPicker period={period} onPeriod={setPeriod} />}
            choice={
              <Card id="benchmark-choice" title="Compare with">
                <Rows>
                  <SelectRow
                    id="benchmark"
                    label="Index"
                    sub={fundText(data.benchmark)}
                    value={data.benchmark}
                    options={BENCHMARK_IDS}
                    name={(id) => BENCHMARKS[id].index}
                    disabled={change.busy}
                    onChange={choose}
                  />
                </Rows>
              </Card>
            }
            problem={change.problem}
          />
        )}
      </Loaded>
    </Screen>
  );
}

const fundText = (id: BenchmarkId) => `${BENCHMARKS[id].fund} (${BENCHMARKS[id].ticker})`;

interface BenchmarkViewProps {
  answer: BenchmarkAnswer;
  /** The first day of the chosen period; null for all of it. */
  from: string | null;
  /** The figures of another period or index are still on screen. */
  stale: boolean;
  periods: ReactNode;
  choice: ReactNode;
  problem: string | null;
}

function BenchmarkView(props: BenchmarkViewProps) {
  const { answer, from } = props;
  const { index } = BENCHMARKS[answer.benchmark];
  const { total, pricesFrom } = answer;
  return (
    <div className="stack">
      {total === null ? null : <Lead total={total.summary} index={index} />}
      {answer.ready ? null : (
        <Notice tone="warning">
          The server has no key for prices, so the index has no new ones. Add EODHD_API_KEY to its
          settings; the README says how.
        </Notice>
      )}
      <Notice tone="error" role="alert">
        {props.problem}
      </Notice>
      {total === null ? (
        <p className="empty-line">{emptyText(answer)}</p>
      ) : (
        <>
          {props.periods}
          <div className={props.stale ? 'history-chart__stale' : undefined} aria-busy={props.stale}>
            {total.points.length < 2 ? (
              <p className="empty-line">No new value was recorded in this time.</p>
            ) : (
              <HistoryChart
                label="Your investments and the index"
                currency={HOME_CURRENCY}
                points={total.points.map((p) => ({
                  date: p.date,
                  value: p.value,
                  base: p.indexValue,
                }))}
                baseName="In the index"
                gapName="Ahead"
              />
            )}
          </div>
        </>
      )}
      <Beside>
        {props.choice}
        {total === null ? null : <SideBySide total={total.summary} />}
      </Beside>
      {answer.accounts.length === 0 ? null : <AccountList accounts={answer.accounts} />}
      {pricesFrom !== null && (from === null || from < pricesFrom) ? (
        <p className="empty-line">
          Prices of the index are known from {dayText(pricesFrom)}, so nothing before that day is
          compared.
        </p>
      ) : null}
      <UnpaidNote accounts={answer.accounts} />
    </div>
  );
}

const emptyText = (answer: BenchmarkAnswer) =>
  answer.pricesFrom !== null
    ? 'The comparison starts with the first value of an investment account.'
    : answer.ready
      ? 'There are no prices of the index yet. The server asks for them every day.'
      : 'The comparison starts once there are prices of the index.';

/** How far ahead or behind, in pounds. */
function Lead({ total, index }: { total: ComparisonSummary; index: string }) {
  const ahead = total.value - total.indexValue;
  const [tone, words] =
    ahead > 0
      ? (['gain', 'Ahead of the'] as const)
      : ahead < 0
        ? (['loss', 'Behind the'] as const)
        : ([undefined, 'Level with the'] as const);
  return (
    <AmountHero
      label={`${words} ${index}`}
      tone={tone}
      sub={`Against the same payments in the index since ${dayText(total.from)}`}
    >
      <Money text={formatAmount(Math.abs(ahead), HOME_CURRENCY)} />
    </AmountHero>
  );
}

const percent = (part: number | null) => (
  <Figure>{part === null ? 'Not known' : formatPercent(part)}</Figure>
);

function SideBySide({ total }: { total: ComparisonSummary }) {
  return (
    <Card id="benchmark-figures" title="Side by side">
      <Rows>
        <MoneyRow
          label="Your investments"
          sub={dayText(total.to)}
          amount={total.value}
          currency={HOME_CURRENCY}
        />
        <MoneyRow
          label="In the index"
          sub="With the same payments"
          amount={total.indexValue}
          currency={HOME_CURRENCY}
        />
        <Row label="Your return" sub="Whatever was paid in, and when">
          {percent(total.returned)}
        </Row>
        <Row label="Return of the index">{percent(total.indexReturned)}</Row>
      </Rows>
    </Card>
  );
}

type ComparedAccount = BenchmarkAnswer['accounts'][number];

const aheadOf = ({ summary }: ComparedAccount) => summary.value - summary.indexValue;

/** The furthest ahead first. */
function AccountList({ accounts }: { accounts: readonly ComparedAccount[] }) {
  const sorted = [...accounts].sort((a, b) => aheadOf(b) - aheadOf(a));
  return (
    <List id="benchmark-accounts" title="Ahead or behind">
      <Rows>
        {sorted.map(({ id, name, summary: a }) => (
          <LinkRow
            key={id}
            to={`/accounts/${id}`}
            label={name}
            sub={
              a.returned === null || a.indexReturned === null
                ? 'Needs a second value'
                : `${formatPercent(a.returned)} · index ${formatPercent(a.indexReturned)}`
            }
            value={<Change amount={a.value - a.indexValue} currency={HOME_CURRENCY} />}
          />
        ))}
      </Rows>
    </List>
  );
}

/** Money that was paid in and not recorded looks like a lead over the index. */
function UnpaidNote({ accounts }: { accounts: readonly ComparedAccount[] }) {
  const names = accounts
    .filter(({ summary }) => !summary.hasPayments && summary.returned !== null)
    .map((a) => a.name);
  if (names.length === 0) return null;
  return (
    <p className="empty-line">
      No payments are recorded for {listNames(names)}, so money paid in there counts as doing better
      than the index.
    </p>
  );
}
