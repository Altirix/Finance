import {
  addDecimals,
  holdingGain,
  HOME_CURRENCY,
  mixOf,
  sharesOf,
  sumKnown,
  type InstrumentKind,
  type MixTarget,
  type Position,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { gainsQuery, mixQuery, positionsQuery } from '../api/queries';
import { About } from '../components/About';
import { AmountHero, Money } from '../components/AmountHero';
import { Beside } from '../components/Beside';
import { List, PlainRows, Row, Rows } from '../components/Card';
import { EmptyState } from '../components/EmptyState';
import { HoldingsIcon, OverlapIcon } from '../components/icons';
import { Loaded, Skeleton } from '../components/Loaded';
import { formatAmount } from '../components/money';
import { Screen } from '../components/Screen';
import { shareText } from '../components/ShareBar';
import { useEditing } from '../components/useEditing';
import { Change } from './GrowthParts';
import { AllGains } from './Gains';
import { HoldingRow } from './HoldingRow';
import { MixCard, MixTargetSheet } from './Mix';

const KIND_GROUPS: readonly { id: string; name: string; kinds: readonly InstrumentKind[] }[] = [
  { id: 'funds', name: 'Funds and ETFs', kinds: ['fund', 'etf'] },
  { id: 'shares', name: 'Shares', kinds: ['share'] },
  { id: 'coins', name: 'Crypto', kinds: ['crypto'] },
  { id: 'others', name: 'Bonds and other', kinds: ['bond', 'other'] },
];

/** The same fund in two accounts is one row. Its cost is unknown when it is in one of them. */
function byInstrument(positions: readonly Position[]) {
  const ids = [...new Set(positions.map((p) => p.instrumentId))];
  return ids
    .flatMap((id) => {
      const parts = positions.filter((p) => p.instrumentId === id);
      const [first] = parts;
      if (first === undefined) return [];
      return {
        ...first,
        quantity: addDecimals(parts.map((p) => p.quantity)),
        cost: sumKnown(parts.map((p) => p.cost)),
        value: sumKnown(parts.map((p) => p.value)),
      };
    })
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
}

export function Holdings() {
  const positions = useQuery(positionsQuery);
  const mixed = useQuery(mixQuery);
  const nothing =
    mixed.data !== undefined && mixOf(mixed.data).total === 0 && mixed.data.unsorted === 0;
  // Drawn together: one that came in later would push the rest down.
  const waiting = [mixed, useQuery(gainsQuery)].some((query) => query.isPending);
  const { editing, edit, toast, sheet } = useEditing<{ target: MixTarget | null }>();
  const mix = nothing ? null : waiting ? (
    <Beside>
      <Skeleton />
    </Beside>
  ) : (
    <Beside>
      <MixCard onEdit={(target) => edit({ target })} />
      <PlainRows>
        <Row
          to="/holdings/overlap"
          Icon={OverlapIcon}
          label="Overlap"
          sub="The companies, countries and sectors inside your funds"
        />
      </PlainRows>
    </Beside>
  );
  return (
    <Screen title="Holdings" toast={toast}>
      <Loaded query={positions}>
        {(data) => (
          <HoldingList positions={data} mix={mix} gains={waiting ? null : <GainsCard />} />
        )}
      </Loaded>
      {editing === null ? null : <MixTargetSheet target={editing.target} {...sheet} />}
    </Screen>
  );
}

/** The gains so far, and the way to them by tax year. */
function GainsCard() {
  const gains = useQuery(gainsQuery);
  if (gains.isError) {
    return (
      <PlainRows>
        <Row to="/holdings/gains" label="Gains" />
      </PlainRows>
    );
  }
  if (gains.data === undefined) return null;
  return (
    <AllGains {...gains.data} title="Gains">
      <Row to="/holdings/gains" label="By tax year" />
    </AllGains>
  );
}

interface HoldingListProps {
  positions: readonly Position[];
  /** Pensions and savings are in the mix too, so it is there without any holding. */
  mix: ReactNode;
  gains: ReactNode;
}

function HoldingList({ positions, mix, gains }: HoldingListProps) {
  const held = byInstrument(positions.filter((p) => p.currency === HOME_CURRENCY));
  if (held.length === 0) {
    return (
      <div className="stack">
        <EmptyState
          icon={<HoldingsIcon />}
          title="No holdings yet"
          text="The funds, shares and coins of an account show here once they come in from its provider or a file."
        />
        {mix}
      </div>
    );
  }
  const shares = sharesOf(held.map((h) => h.value ?? 0));
  const shareOf = new Map(held.map((h, i) => [h.instrumentId, shares[i] ?? null]));
  const total = held.reduce((sum, h) => sum + (h.value ?? 0), 0);
  // The gain of the ones with a cost, so one unknown cost does not hide all the others.
  const known = held.filter((h) => holdingGain(h) !== null);
  const gain = holdingGain({
    cost: sumKnown(known.map((h) => h.cost)),
    value: sumKnown(known.map((h) => h.value)),
  });
  const unknown = held.length - known.length;
  const foreign = positions.some((p) => p.currency !== HOME_CURRENCY);
  return (
    <div className="stack">
      <AmountHero
        label="Value of holdings"
        sub={
          known.length === 0 || gain === null ? undefined : (
            <>
              <Change amount={gain.gain} currency={HOME_CURRENCY} returned={gain.returned} /> on
              what you paid{unknown === 0 ? '' : `, without ${unknown} of unknown cost or value`}
            </>
          )
        }
      >
        <Money text={formatAmount(total, HOME_CURRENCY)} />
      </AmountHero>
      {KIND_GROUPS.map(({ id, name, kinds }) => {
        const rows = held.filter((h) => kinds.includes(h.kind));
        if (rows.length === 0) return null;
        return (
          <List key={id} id={`kind-${id}`} title={name}>
            <Rows>
              {rows.map((h) => {
                const share = shareOf.get(h.instrumentId) ?? null;
                return (
                  <HoldingRow
                    key={h.instrumentId}
                    holding={h}
                    currency={HOME_CURRENCY}
                    note={share === null || held.length < 2 ? undefined : shareText(share)}
                  />
                );
              })}
            </Rows>
          </List>
        );
      })}
      <Beside>{gains}</Beside>
      {mix}
      {foreign ? (
        <About>
          <p>Accounts in another currency show their holdings on their own page.</p>
        </About>
      ) : null}
    </div>
  );
}
