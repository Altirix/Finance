import { holdingGain, type Holding } from '@finance/core';
import type { ReactNode } from 'react';
import { Row } from '../components/Card';
import { formatAmount, formatQuantity } from '../components/money';
import { RowFigures } from '../components/RowFigures';
import { Change } from './GrowthParts';

interface HoldingRowProps {
  holding: Pick<Holding, 'instrumentId' | 'name' | 'symbol' | 'quantity' | 'cost' | 'value'>;
  currency: string;
  /** Something more for the last line, such as its share of the whole. */
  note?: ReactNode;
}

/** A fund, share or coin with its value and the gain since it was bought. Opens its own page. */
export function HoldingRow({ holding, currency, note }: HoldingRowProps) {
  const { name, symbol, value } = holding;
  const quantity = formatQuantity(holding.quantity);
  const grown = holdingGain(holding);
  return (
    <Row
      to={`/holdings/${holding.instrumentId}`}
      label={name}
      sub={symbol === null ? quantity : `${quantity} ${symbol}`}
      value={
        <RowFigures
          value={value === null ? 'No value' : formatAmount(value, currency)}
          change={
            grown === null ? (
              'Cost not known'
            ) : (
              <Change amount={grown.gain} currency={currency} returned={grown.returned} />
            )
          }
          note={note}
        />
      }
    />
  );
}
