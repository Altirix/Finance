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
import { instrumentQuery } from '../api/queries';
import { useParams } from '../app/router';
import { AmountHero, Money } from '../components/AmountHero';
import { Beside } from '../components/Beside';
import { Card, Row, Rows } from '../components/Card';
import { dayText } from '../components/dates';
import { HistoryChart } from '../components/HistoryChart';
import { Loaded } from '../components/Loaded';
import { LongRows } from '../components/LongRows';
import { formatAmount, formatChange, formatQuantity } from '../components/money';
import { Screen } from '../components/Screen';
import { GainSplit, GainValue, unknownText } from './GainParts';
import { Change } from './GrowthParts';

const ORDERS_SHOWN = 10;

export function HoldingPage() {
  const { instrumentId = '' } = useParams<'instrumentId'>();
  const detail = useQuery(instrumentQuery(instrumentId));
  return (
    <Screen title={detail.data?.name ?? 'Holding'} backTo="/holdings">
      <Loaded query={detail}>{(data) => <HoldingView key={instrumentId} {...data} />}</Loaded>
    </Screen>
  );
}

function HoldingView(detail: InstrumentDetail) {
  const { currency, positions, history, orders, gains, symbol } = detail;
  const value = sumKnown(positions.map((p) => p.value));
  const cost = sumKnown(positions.map((p) => p.cost));
  const grown = positions.length === 0 ? null : holdingGain({ cost, value });
  const quantity = formatQuantity(addDecimals(positions.map((p) => p.quantity)));
  return (
    <div className="stack">
      <AmountHero
        label={positions.length === 0 ? 'Not held any more' : 'Value'}
        sub={
          positions.length === 0 ? undefined : (
            <>
              {grown === null ? (
                cost === null ? (
                  'Cost not known'
                ) : (
                  `Cost ${formatAmount(cost, currency)}`
                )
              ) : (
                <>
                  <Change amount={grown.gain} currency={currency} returned={grown.returned} /> on
                  the {formatAmount(cost ?? 0, currency)} you paid
                </>
              )}
              {` · ${symbol === null ? quantity : `${quantity} ${symbol}`}`}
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
                <Row
                  key={p.accountId}
                  to={`/accounts/${p.accountId}`}
                  label={p.accountName}
                  sub={formatQuantity(p.quantity)}
                  value={p.value === null ? 'No value' : formatAmount(p.value, currency)}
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
              value={
                <GainValue
                  amount={sums.unknownSales > 0 ? null : sums.realised + sums.dividends}
                  currency={currency}
                />
              }
            />
          );
        })}
      </Rows>
    </Card>
  );
}

function Orders({ orders, currency }: { orders: readonly Order[]; currency: string }) {
  if (orders.length === 0) return null;
  return (
    <Card id="orders" title="Orders">
      <LongRows items={orders} limit={ORDERS_SHOWN}>
        {(order) => (
          <Row
            key={order.id}
            label={`${order.side === 'buy' ? 'Bought' : 'Sold'} ${formatQuantity(order.quantity)}`}
            sub={`${dayText(order.date)} · ${order.accountName}`}
            value={formatAmount(order.total, currency)}
          />
        )}
      </LongRows>
    </Card>
  );
}
