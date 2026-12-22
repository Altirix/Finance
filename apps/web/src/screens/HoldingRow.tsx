import { holdingGain, type Holding } from '@finance/core';
import type { ReactNode } from 'react';
import { ChildLink } from '../components/ChildLink';
import { ChevronRightIcon } from '../components/icons';
import { formatAmount } from '../components/money';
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
  const { name, symbol, quantity, value } = holding;
  const grown = holdingGain(holding);
  return (
    <li>
      <ChildLink className="split-line link-row" to={`/holdings/${holding.instrumentId}`}>
        <span className="split-line__who">
          <span className="split-line__name">{name}</span>
          <span className="split-line__sub">
            {symbol === null ? quantity : `${quantity} ${symbol}`}
          </span>
        </span>
        <span className="link-row__value">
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
        </span>
        <ChevronRightIcon className="icon link-row__chevron" />
      </ChildLink>
    </li>
  );
}
