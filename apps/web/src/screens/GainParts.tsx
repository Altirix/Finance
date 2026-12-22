import type { AllowanceAnswer, YearGains } from '@finance/core';
import type { ReactNode } from 'react';
import { Card, Row, Rows } from '../components/Card';
import { Notice } from '../components/Notice';
import { plural } from '../components/words';
import { Change } from './GrowthParts';
import { formatAmount } from '../components/money';

type Sums = Omit<YearGains, 'year' | 'sheltered'>;

/** A gain at the end of a row, or that it is not known. */
export function GainValue({ amount, currency }: { amount: number | null; currency: string }) {
  return amount === null ? 'Not known' : <Change amount={amount} currency={currency} />;
}

/** What sales left out of a realised gain, or nothing. */
export const unknownText = (sums: Pick<Sums, 'unknownSales'>): string | undefined =>
  sums.unknownSales === 0
    ? undefined
    : `Without ${plural(sums.unknownSales, 'sale')} of unknown cost`;

/** Says that HMRC may want to hear about the year's sales, and why. */
export function MustReport({ reason }: { reason: AllowanceAnswer['capitalGains']['mustReport'] }) {
  if (reason === null) return null;
  return (
    <Notice tone="warning">
      You may have to report this year to HMRC, even if no tax is due:{' '}
      {reason === 'gains'
        ? 'your gains before losses are above the tax-free amount.'
        : 'you sold for more than the reporting limit.'}
    </Notice>
  );
}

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
        <Row
          label="Realised"
          sub={unknownText(sums) ?? 'From what you sold'}
          value={<GainValue amount={sums.realised} currency={currency} />}
        />
        {unrealised === undefined ? null : (
          <Row
            label="Unrealised"
            sub={unrealised.note ?? 'On what you still hold'}
            value={<GainValue amount={unrealised.amount} currency={currency} />}
          />
        )}
        <Row label="Dividends" value={formatAmount(sums.dividends, currency)} />
        <Row
          label="Total"
          value={
            <GainValue
              amount={known ? parts.reduce<number>((sum, part) => sum + (part ?? 0), 0) : null}
              currency={currency}
            />
          }
        />
        {props.children}
      </Rows>
    </Card>
  );
}
