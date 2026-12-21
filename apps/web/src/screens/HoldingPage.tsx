import {
  addDecimals,
  holdingGain,
  sumKnown,
  sumYears,
  taxYearName,
  type InstrumentDetail,
  type Order,
  type YearGains,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { instrumentQuery } from '../api/queries';
import { useParams } from '../app/router';
import { AmountHero, Money } from '../components/AmountHero';
import { Beside } from '../components/Beside';
import { Card, LinkRow, Row, Rows } from '../components/Card';
import { dayText } from '../components/dates';
import { HistoryChart } from '../components/HistoryChart';
import { formatAmount, formatChange } from '../components/money';
import { PageHeader } from '../components/PageHeader';
import { GainSplit, GainValue, unknownText } from './GainParts';
import { Change } from './GrowthParts';
import { LoadProblem, Skeleton } from './parts';

const ORDERS_SHOWN = 10;

export function HoldingPage() {
  const { instrumentId = '' } = useParams<'instrumentId'>();
  const detail = useQuery(instrumentQuery(instrumentId));
  return (
    <section aria-labelledby="screen-title">
      <PageHeader title={detail.data?.name ?? 'Holding'} backTo="/holdings" />
      {detail.data !== undefined ? (
        <HoldingView key={instrumentId} {...detail.data} />
      ) : detail.isError ? (
        <LoadProblem error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <Skeleton />
      )}
    </section>
  );
}

function HoldingView(detail: InstrumentDetail) {
  const { currency, positions, history, orders, gains, symbol } = detail;
  const value = sumKnown(positions.map((p) => p.value));
  const cost = sumKnown(positions.map((p) => p.cost));
  const grown = positions.length === 0 ? null : holdingGain({ cost, value });
  const quantity = addDecimals(positions.map((p) => p.quantity));
  const amount = (minor: number) => (
    <span className="text-amount split-line__amount">{formatAmount(minor, currency)}</span>
  );
  return (
    <div className="stack">
      <AmountHero
        label={positions.length === 0 ? 'Not held any more' : 'Value'}
        sub={
          grown === null ? undefined : (
            <>
              <Change amount={grown.gain} currency={currency} returned={grown.returned} /> on what
              you paid
            </>
          )
        }
      >
        {positions.length === 0 ? undefined : value === null ? (
          'No value'
        ) : (
          <Money text={formatAmount(value, currency)} />
        )}
      </AmountHero>
      {history.length < 2 ? null : (
        <HistoryChart
          label="Value over time"
          points={history.map((h) => ({ date: h.date, value: h.value, base: h.cost }))}
          currency={currency}
          baseName="Cost"
        />
      )}
      <Beside>
        {positions.length === 0 ? null : (
          <Card id="facts" title="Your holding">
            <Rows>
              <Row label="Quantity">
                <span className="split-line__amount">
                  {symbol === null ? quantity : `${quantity} ${symbol}`}
                </span>
              </Row>
              <Row label="Cost">
                {cost === null ? (
                  <span className="split-line__amount">Not known</span>
                ) : (
                  amount(cost)
                )}
              </Row>
            </Rows>
          </Card>
        )}
        <GainSplit
          id="gains"
          title="Gains"
          sums={sumYears(gains.years)}
          unrealised={{
            amount: gains.unrealised,
            note: gains.matched ? 'After HMRC’s share matching' : undefined,
          }}
          currency={currency}
        />
        <GainYears years={gains.years} currency={currency} />
        {positions.length === 0 ? null : (
          <Card id="held-in" title="Held in">
            <Rows>
              {positions.map((p) => (
                <LinkRow
                  key={p.accountId}
                  to={`/accounts/${p.accountId}`}
                  label={p.accountName}
                  sub={p.quantity}
                  value={p.value === null ? 'No value' : amount(p.value)}
                />
              ))}
            </Rows>
          </Card>
        )}
      </Beside>
      <Orders orders={orders} currency={currency} />
    </div>
  );
}

/** What was sold and paid out in each tax year, newest first. */
function GainYears({ years, currency }: { years: readonly YearGains[]; currency: string }) {
  if (years.length === 0) return null;
  return (
    <Card id="gain-years" title="By tax year">
      <Rows>
        {[...new Set(years.map((y) => y.year))].map((year) => {
          const sums = sumYears(years.filter((y) => y.year === year));
          return (
            <Row
              key={year}
              label={taxYearName(year)}
              sub={
                unknownText(sums) ??
                `${formatChange(sums.realised, currency)} realised · ${formatAmount(sums.dividends, currency)} dividends`
              }
            >
              <GainValue
                amount={sums.unknownSales > 0 ? null : sums.realised + sums.dividends}
                currency={currency}
              />
            </Row>
          );
        })}
      </Rows>
    </Card>
  );
}

function Orders({ orders, currency }: { orders: readonly Order[]; currency: string }) {
  const [all, setAll] = useState(false);
  if (orders.length === 0) return null;
  const shown = all ? orders : orders.slice(0, ORDERS_SHOWN);
  return (
    <Card id="orders" title="Orders">
      <Rows>
        {shown.map((order) => (
          <Row
            key={order.id}
            label={`${order.side === 'buy' ? 'Bought' : 'Sold'} ${order.quantity}`}
            sub={`${dayText(order.date)} · ${order.accountName}`}
          >
            <span className="text-amount split-line__amount">
              {formatAmount(order.total, currency)}
            </span>
          </Row>
        ))}
      </Rows>
      {shown.length === orders.length ? null : (
        <button type="button" className="button button--ghost" onClick={() => setAll(true)}>
          Show all {orders.length}
        </button>
      )}
    </Card>
  );
}
