import {
  MIX_PARTS,
  mixOf,
  mixPartName,
  type MixPart,
  type MixRow,
  type MixTarget,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api/client';
import { mixChanged, mixQuery } from '../api/queries';
import { ButtonRow, Card, LinkRow, Row, Rows } from '../components/Card';
import { FieldSheet, type SheetProps } from '../components/FieldSheet';
import { Figure } from '../components/MoneyRow';
import { shareText } from '../components/ShareBar';
import { pounds, PoundsRow } from '../components/TaxParts';
import { listNames } from '../components/words';
import { readPercent } from './amount-text';

const targetText = (target: MixTarget) =>
  listNames(
    MIX_PARTS.filter((part) => target[part] > 0).map(
      (part) => `${target[part]}% ${mixPartName(part).toLowerCase()}`,
    ),
  );

/** "70%, target 80%" */
function rowText({ share, target }: MixRow): string {
  const now = share === null ? 'None yet' : shareText(share);
  return target === null ? now : `${now}, target ${target}%`;
}

/** What the money is in, beside the split the person wants, and what to add to next. */
export function MixCard({ onEdit }: { onEdit: (target: MixTarget | null) => void }) {
  const { data } = useQuery(mixQuery);
  if (data === undefined) return null;
  const { target, unsorted } = data;
  const { rows, next, total } = mixOf(data);
  if (total === 0 && unsorted === 0) return null;
  return (
    <Card id="mix" title="Mix">
      <Rows>
        {target === null || total === 0 ? null : next === null ? (
          <Row label="On target" sub="No part is more than 1% of the total away" />
        ) : (
          <Row label="Add to next" sub={`${pounds(next.gap)} below your target`}>
            <Figure>{mixPartName(next.part)}</Figure>
          </Row>
        )}
        {rows.map((row) => (
          <PoundsRow
            key={row.part}
            label={mixPartName(row.part)}
            sub={rowText(row)}
            amount={row.amount}
          />
        ))}
        {unsorted === 0 ? null : (
          <LinkRow
            to="/holdings/overlap"
            label="Not sorted yet"
            sub="Choose a fund like it"
            value={<Figure>{pounds(unsorted)}</Figure>}
          />
        )}
        <ButtonRow
          label="Target"
          sub={target === null ? 'The split you want' : targetText(target)}
          value={target === null ? 'Set' : 'Change'}
          onClick={() => onEdit(target)}
        />
      </Rows>
    </Card>
  );
}

const byPart = <T,>(of: (part: MixPart) => T): Record<MixPart, T> => ({
  shares: of('shares'),
  bonds: of('bonds'),
  cash: of('cash'),
  crypto: of('crypto'),
});

const SUBS: Partial<Record<MixPart, string>> = {
  cash: 'Savings, not current accounts',
};

/** The split the person wants, in whole percent. */
export function MixTargetSheet({ target, ...sheet }: SheetProps & { target: MixTarget | null }) {
  const [texts, setTexts] = useState(() =>
    byPart((part) => (target === null || target[part] === 0 ? '' : String(target[part]))),
  );
  const typed = byPart((part) => readPercent(texts[part]));
  const wanted: MixTarget = byPart((part) => typed[part].percent ?? 0);
  const sum = MIX_PARTS.reduce((all, part) => all + wanted[part], 0);
  return (
    <FieldSheet
      {...sheet}
      title="Target mix"
      heading="The split you want"
      fields={MIX_PARTS.map((part) => ({
        id: `mix-${part}`,
        label: mixPartName(part),
        ...(SUBS[part] === undefined ? {} : { sub: SUBS[part] }),
        unit: '%',
        placeholder: '0',
        value: texts[part],
        error: typed[part].error,
        onChange: (text) => setTexts((now) => ({ ...now, [part]: text })),
      }))}
      problem={sum === 100 ? null : `These add up to ${sum}%. Make it 100%.`}
      save={() => api.setMixTarget(wanted)}
      clear={
        target === null ? null : { words: 'Remove the target', run: () => api.setMixTarget(null) }
      }
      changed={mixChanged}
      saved="Target saved."
    >
      Funds count as what is inside them. Finance only compares: it never buys or sells.
    </FieldSheet>
  );
}
