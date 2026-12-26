import {
  BENCHMARK_IDS,
  BENCHMARKS,
  HOME_CURRENCY,
  tracksGrowth,
  type Account,
  type BenchmarkAnswer,
  type BenchmarkId,
  type ComparisonSummary,
  type Growth,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import {
  accountGrowthQuery,
  accountsChanged,
  accountsQuery,
  benchmarkQuery,
  growthQuery,
} from '../api/queries';
import { inBackground } from '../app/background';
import { useLocation, useNavigate, useSearchParams } from '../app/router';
import { About } from '../components/About';
import { AmountHero, Money } from '../components/AmountHero';
import { Beside } from '../components/Beside';
import { Card, List, Row, Rows } from '../components/Card';
import { dayText } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { HistoryChart } from '../components/HistoryChart';
import { ChartIcon } from '../components/icons';
import { Loaded, LoadProblem, Skeleton } from '../components/Loaded';
import { formatAmount, formatChange, formatPercent } from '../components/money';
import { Notice } from '../components/Notice';
import { Picker, Pickers } from '../components/Picker';
import { Screen } from '../components/Screen';
import { Segments } from '../components/Segments';
import { useTask } from '../components/useTask';
import {
  Change,
  growthLine,
  GrowthDetails,
  GrowthNotes,
  howItGrewPath,
  NoChart,
  PastNote,
  PastNotes,
  PeriodPicker,
  usePeriod,
  type Period,
} from './GrowthParts';
import { NoAccounts } from './NoAccounts';

const ALL = 'all';

/** Growth in full, of everything or of one account, and an index that got the same payments. */
export function HowItGrew() {
  const accounts = useQuery(accountsQuery);
  return (
    <Screen title="How it grew" backTo="/overview">
      <Loaded query={accounts}>
        {(data) => (data.length === 0 ? <NoAccounts /> : <GrowthPage accounts={data} />)}
      </Loaded>
    </Screen>
  );
}

function GrowthPage({ accounts }: { accounts: readonly Account[] }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [search] = useSearchParams();
  const { period, setPeriod, from } = usePeriod();
  const tracked = accounts.filter((a) => tracksGrowth(a.type));
  // The address keeps the choice, so an account's page can open its own growth.
  const account = tracked.find((a) => a.id === search.get('account'));
  const total = useQuery(growthQuery(from));
  const one = useQuery({
    ...accountGrowthQuery(account?.id ?? '', from),
    enabled: account !== undefined,
  });
  const beside = useQuery(benchmarkQuery(from));
  const change = useTask(problemText);
  const shown = account === undefined ? total : one;
  const growth = account === undefined ? total.data?.growth : one.data?.growth;
  const currency = account?.currency ?? HOME_CURRENCY;
  const show = (id: string) =>
    inBackground(
      navigate(
        { pathname: location.pathname, search: id === ALL ? '' : `?account=${id}` },
        { replace: true, state: location.state },
      ),
    );
  const compared =
    account === undefined
      ? beside.data?.total?.summary
      : beside.data?.accounts.find((a) => a.id === account.id)?.summary;
  return (
    <div className="stack">
      <Pickers>
        <Picker
          id="growth-account"
          label="Account"
          value={account?.id ?? ALL}
          options={[ALL, ...tracked.map((a) => a.id)]}
          name={(id) => tracked.find((a) => a.id === id)?.name ?? 'All accounts'}
          onChange={show}
        />
        {beside.data === undefined ? null : (
          <Picker
            id="benchmark"
            label="Index"
            value={beside.data.benchmark}
            options={BENCHMARK_IDS}
            name={(id) => BENCHMARKS[id].index}
            disabled={change.busy}
            onChange={(benchmark: BenchmarkId) =>
              change.run(async () => {
                await api.setBenchmark(benchmark);
                await accountsChanged();
              })
            }
          />
        )}
      </Pickers>
      <Notice tone="error" role="alert">
        {change.problem}
      </Notice>
      {shown.isError ? <LoadProblem query={shown} /> : null}
      {growth === null ? (
        <EmptyState
          icon={<ChartIcon />}
          title="No growth yet"
          text="It starts with the first value of an investment account."
        />
      ) : growth === undefined ? (
        shown.isError ? null : (
          <Skeleton />
        )
      ) : (
        <>
          <Lead growth={growth} currency={currency} />
          <PeriodPicker period={period} onPeriod={setPeriod} />
          <Charts
            key={account?.id ?? ALL}
            growth={growth}
            currency={currency}
            period={period}
            worth={account === undefined ? (total.data?.worth ?? []) : []}
            index={account === undefined ? (beside.data?.total?.points ?? []) : []}
            stale={shown.isPlaceholderData || beside.isPlaceholderData || change.busy}
          />
          {account === undefined ? (
            <PastNotes past={total.data?.past ?? []} accounts={accounts} />
          ) : (
            <PastNote past={one.data?.past ?? null} />
          )}
        </>
      )}
      <Beside>
        {growth == null ? null : <GrowthDetails summary={growth.summary} currency={currency} />}
        {beside.isError ? <LoadProblem query={beside} /> : null}
        {compared === undefined || beside.data === undefined ? null : (
          <BesideIndex compared={compared} benchmark={beside.data.benchmark} />
        )}
        {beside.data === undefined || growth === null ? null : <Missing answer={beside.data} />}
      </Beside>
      {account === undefined && beside.data !== undefined ? (
        <AccountList accounts={beside.data.accounts} />
      ) : null}
      <About>
        <GrowthNotes accounts={account === undefined ? accounts : [account]} growth={total.data} />
        {beside.data === undefined ? null : <IndexNotes answer={beside.data} from={from} />}
      </About>
    </div>
  );
}

function Lead({ growth, currency }: { growth: Growth; currency: string }) {
  const { gain, returned, from } = growth.summary;
  const since = `Since ${dayText(from)}`;
  return (
    <AmountHero
      label="Growth"
      tone={gain > 0 ? 'gain' : gain < 0 ? 'loss' : undefined}
      sub={returned === null ? since : `${since}, a return of ${formatPercent(returned)}`}
    >
      <Money text={formatChange(gain, currency)} />
    </AmountHero>
  );
}

const VIEWS = { growth: 'Growth', value: 'Value', worth: 'Net worth', index: 'Index' } as const;
type View = keyof typeof VIEWS;

interface ChartsProps {
  growth: Growth;
  currency: string;
  period: Period;
  /** Everything owned and owed. Empty for one account. */
  worth: NonNullable<Parameters<typeof worthLines>[0]>;
  /** The value beside the index. Empty for one account, or without prices. */
  index: NonNullable<BenchmarkAnswer['total']>['points'];
  /** The figures of another period or account are still on screen. */
  stale: boolean;
}

/** One chart, and the switch for what it shows. */
function Charts({ growth, currency, period, worth, index, stale }: ChartsProps) {
  const [picked, setPicked] = useState<View>('growth');
  const has: Record<View, boolean> = {
    growth: true,
    value: true,
    worth: worth.length > 1,
    index: index.length > 1,
  };
  // A shorter period can leave a view with nothing to draw.
  const view = has[picked] ? picked : 'growth';
  const lines = {
    growth: () => growthLine(growth),
    value: () => ({
      points: growth.points.map((p) => ({ date: p.date, value: p.value, base: p.added })),
      baseName: 'Without growth',
    }),
    worth: () => worthLines(worth),
    index: () => ({
      points: index.map((p) => ({ date: p.date, value: p.value, base: p.indexValue })),
      baseName: 'In the index',
      gapName: 'Ahead',
    }),
  }[view]();
  return (
    <div className={stale ? 'history-chart__stale' : undefined} aria-busy={stale}>
      {growth.points.length < 2 ? (
        <NoChart period={period} />
      ) : (
        <HistoryChart
          label={`${VIEWS[view]} over time`}
          currency={currency}
          {...lines}
          action={
            <Segments
              label="Shown in the chart"
              value={view}
              options={(Object.keys(VIEWS) as View[]).filter((id) => has[id])}
              text={(option) => VIEWS[option]}
              onChange={setPicked}
            />
          }
        />
      )}
    </div>
  );
}

/** Net worth, with a dashed line of what is owned above it when something is owed. */
function worthLines(worth: readonly { date: string; owned: number; owed: number }[]) {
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

const percent = (part: number | null) => (part === null ? 'Not known' : formatPercent(part));

/** The same payments on the same days in an index fund. It starts with the first price. */
function BesideIndex(props: { compared: ComparisonSummary; benchmark: BenchmarkId }) {
  const { compared } = props;
  const ahead = compared.value - compared.indexValue;
  return (
    <Card id="beside-index" title={`Beside the ${BENCHMARKS[props.benchmark].index}`}>
      <Rows>
        <Row
          label={ahead > 0 ? 'Ahead' : ahead < 0 ? 'Behind' : 'Level'}
          sub={`Since ${dayText(compared.from)}`}
          value={<Change amount={ahead} currency={HOME_CURRENCY} />}
        />
        <Row
          label="Your value"
          sub={dayText(compared.to)}
          value={formatAmount(compared.value, HOME_CURRENCY)}
        />
        <Row
          label="In the index"
          sub="With the same payments"
          value={formatAmount(compared.indexValue, HOME_CURRENCY)}
        />
        <Row
          label="Your return"
          sub="Whatever was paid in, and when"
          value={percent(compared.returned)}
        />
        <Row label="Return of the index" value={percent(compared.indexReturned)} />
      </Rows>
    </Card>
  );
}

/** Why there is no index to compare with. */
function Missing({ answer }: { answer: BenchmarkAnswer }) {
  return (
    <>
      {answer.ready ? null : (
        <Notice tone="warning">
          The server has no key for prices, so the index has no new ones. Add EODHD_API_KEY to its
          settings; the README says how.
        </Notice>
      )}
      {answer.pricesFrom !== null ? null : (
        <p className="empty-line">
          {answer.ready
            ? 'There are no prices of the index yet. The server asks for them every day.'
            : 'The comparison starts once there are prices of the index.'}
        </p>
      )}
    </>
  );
}

type ComparedAccount = BenchmarkAnswer['accounts'][number];

const aheadOf = ({ summary }: ComparedAccount) => summary.value - summary.indexValue;

/** The furthest ahead first. */
function AccountList({ accounts }: { accounts: readonly ComparedAccount[] }) {
  if (accounts.length === 0) return null;
  const sorted = [...accounts].sort((a, b) => aheadOf(b) - aheadOf(a));
  return (
    <List id="compared-accounts" title="Ahead of the index or behind">
      <Rows>
        {sorted.map((a) => (
          <Row
            key={a.id}
            to={howItGrewPath(a.id)}
            label={a.name}
            sub={
              a.summary.returned === null || a.summary.indexReturned === null
                ? 'Needs a second value'
                : `${formatPercent(a.summary.returned)} · index ${formatPercent(a.summary.indexReturned)}`
            }
            value={<Change amount={aheadOf(a)} currency={HOME_CURRENCY} />}
          />
        ))}
      </Rows>
    </List>
  );
}

function IndexNotes({ answer, from }: { answer: BenchmarkAnswer; from: string | null }) {
  const { fund, ticker } = BENCHMARKS[answer.benchmark];
  const { pricesFrom } = answer;
  return (
    <>
      <p>
        The index is the price of one fund that follows it: {fund} ({ticker}). It gets the same
        payments as you made, on the same days.
      </p>
      {pricesFrom !== null && (from === null || from < pricesFrom) ? (
        <p>
          Prices of the index are known from {dayText(pricesFrom)}, so nothing before that day is
          compared.
        </p>
      ) : null}
    </>
  );
}
