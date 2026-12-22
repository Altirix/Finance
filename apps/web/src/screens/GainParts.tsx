import type { YearGains } from '@finance/core';
import type { ReactNode } from 'react';
import { Card, Row, Rows } from '../components/Card';
import { formatAmount } from '../components/money';
import { Change } from './GrowthParts';

type Sums = Omit<YearGains, 'year' | 'sheltered'>;

const salesText = (count: number) => (count === 1 ? '1 sale' : `${count} sales`);

/** A gain at the end of a row, or that it is not known. */
export function GainValue({ amount, currency }: { amount: number | null; currency: string }) {
  return (
    <span className="text-amount split-line__amount">
      {amount === null ? 'Not known' : <Change amount={amount} currency={currency} />}
    </span>
  );
}

/** What sales left out of a realised gain, or nothing. */
export const unknownText = (sums: Sums): string | undefined =>
  sums.unknownSales === 0 ? undefined : `Without ${salesText(sums.unknownSales)} of unknown cost`;

interface GainSplitProps {
  id: string;
  title: string;
  sums: Sums;
  /** On what is still held. Left out for a single year: it is a figure of today. */
  unrealised?: { amount: number | null; note?: string };
  currency: string;
  /** Rows after the total. */
  children?: ReactNode;
}

/** The gain in its parts: made by selling, on what is still held, and paid out. */
export function GainSplit(props: GainSplitProps) {
  const { sums, unrealised, currency } = props;
  const parts = [sums.realised, sums.dividends, ...(unrealised ? [unrealised.amount] : [])];
  const known = parts.every((part) => part !== null) && sums.unknownSales === 0;
  return (
    <Card id={props.id} title={props.title}>
      <Rows>
        <Row label="Realised" sub={unknownText(sums) ?? 'From what you sold'}>
          <GainValue amount={sums.realised} currency={currency} />
        </Row>
        {unrealised === undefined ? null : (
          <Row label="Unrealised" sub={unrealised.note ?? 'On what you still hold'}>
            <GainValue amount={unrealised.amount} currency={currency} />
          </Row>
        )}
        <Row label="Dividends">
          <span className="text-amount split-line__amount">
            {formatAmount(sums.dividends, currency)}
          </span>
        </Row>
        <Row label="Total">
          <GainValue
            amount={known ? parts.reduce<number>((sum, part) => sum + (part ?? 0), 0) : null}
            currency={currency}
          />
        </Row>
        {props.children}
      </Rows>
    </Card>
  );
}
