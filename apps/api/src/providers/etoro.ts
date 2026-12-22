import { addDecimals, londonDay, type InstrumentKind } from '@finance/core';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { mergeHoldings } from './holdings';
import { readAnswer, send } from './http';
import { inPence, ratesNow } from './in-pounds';
import { Decimal, isZero, POUNDS } from './numbers';
import {
  ConnectorError,
  type Connector,
  type ProviderAccount,
  type ProviderHolding,
  type ReadContext,
} from './types';

/*
 * eToro's public API (https://api-portal.etoro.com). It gives what an account is worth and holds.
 * It has no list of deposits, and closed trades of the last year only, without saying which were
 * real shares: so no history is read, and the person types in what they paid.
 */

const ORIGIN = 'https://public-api.etoro.com';
const ID = 'etoro';
const NAME = 'eToro';
/** Of one request about instruments, to keep its address short. */
const INSTRUMENTS_AT_ONCE = 100;
/** `settlementTypeID` of something really owned. The others are contracts for difference and so on. */
const REAL_ASSET = 1;

async function get(context: ReadContext, path: string): Promise<unknown> {
  const { apiKey = '', userKey = '' } = context.credentials;
  const { status, body } = await send(context, NAME, `${ORIGIN}/api/v1${path}`, {
    headers: { 'x-request-id': randomUUID(), 'x-api-key': apiKey, 'x-user-key': userKey },
  });
  if (status === 401) throw new ConnectorError('key_refused', `${NAME} refused the key`);
  if (status === 403) throw new ConnectorError('key_lacks_access', `The ${NAME} key lacks access`);
  if (status !== 200) throw new ConnectorError('unexpected', `${NAME} answered ${status}`);
  return body;
}

const Me = z.object({ realCid: z.number() });
const Totals = z.object({
  accountCurrency: z.string(),
  accountTotals: z.object({
    accountTotalValue: Decimal,
    accountAvailableCash: Decimal,
    accountFrozenCash: Decimal,
  }),
});
const Position = z.object({
  instrumentID: z.number(),
  isBuy: z.boolean(),
  settlementTypeID: z.number(),
  units: Decimal,
  amount: Decimal,
  unrealizedPnL: z.object({ pnL: Decimal }).nullish(),
});
const Portfolio = z.object({
  clientPortfolio: z.object({
    positions: z.array(Position),
    /** The people that are copied, each with their positions. */
    mirrors: z.array(z.object({ positions: z.array(Position).nullish() })).nullish(),
  }),
});
const Types = z.object({
  instrumentTypes: z.array(
    z.object({ instrumentTypeID: z.number(), instrumentTypeDescription: z.string() }),
  ),
});
const Instruments = z.object({
  instrumentDisplayDatas: z.array(
    z.object({
      instrumentID: z.number(),
      instrumentDisplayName: z.string().nullish(),
      instrumentTypeID: z.number(),
      symbolFull: z.string().nullish(),
    }),
  ),
});
type Instrument = z.infer<typeof Instruments>['instrumentDisplayDatas'][number];

function kindOf(type: string | undefined): InstrumentKind {
  if (type === undefined) return 'other';
  if (/crypto/i.test(type)) return 'crypto';
  if (/etf/i.test(type)) return 'etf';
  return /stock/i.test(type) ? 'share' : 'other';
}

async function readInstruments(context: ReadContext, ids: readonly number[]) {
  const found = new Map<number, Instrument & { kind: InstrumentKind }>();
  if (ids.length === 0) return found;
  const { instrumentTypes } = readAnswer(
    Types,
    await get(context, '/market-data/instrument-types'),
    'instrument types',
  );
  const types = new Map(
    instrumentTypes.map((t) => [t.instrumentTypeID, t.instrumentTypeDescription]),
  );
  for (let at = 0; at < ids.length; at += INSTRUMENTS_AT_ONCE) {
    const some = ids.slice(at, at + INSTRUMENTS_AT_ONCE).join(',');
    const answer = await get(context, `/market-data/instruments?instrumentIds=${some}`);
    for (const one of readAnswer(Instruments, answer, 'instruments').instrumentDisplayDatas) {
      found.set(one.instrumentID, { ...one, kind: kindOf(types.get(one.instrumentTypeID)) });
    }
  }
  return found;
}

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const me = readAnswer(Me, await get(context, '/me'), 'account');
  const { accountCurrency, accountTotals } = readAnswer(
    Totals,
    await get(context, '/trading/info/aggregate-portfolio'),
    'totals',
  );
  const { clientPortfolio: portfolio } = readAnswer(
    Portfolio,
    await get(context, '/trading/info/real/pnl'),
    'portfolio',
  );
  const owned = [
    ...portfolio.positions,
    ...(portfolio.mirrors ?? []).flatMap((m) => m.positions ?? []),
  ].filter((p) => p.isBuy && p.settlementTypeID === REAL_ASSET && !isZero(p.units));
  const instruments = await readInstruments(context, [
    ...new Set(owned.map((p) => p.instrumentID)),
  ]);

  const rate = ratesNow(context);
  const date = londonDay(context.now);
  const items: ProviderHolding[] = [];
  for (const { instrumentID: id, units, amount, unrealizedPnL: gain } of owned) {
    const instrument = instruments.get(id);
    const symbol = instrument?.symbolFull || null;
    items.push({
      instrument: {
        kind: instrument?.kind ?? 'other',
        name: instrument?.instrumentDisplayName || symbol || 'Unnamed holding',
        symbol,
        isin: null,
        localId: String(id),
      },
      quantity: units,
      // It was paid in dollars, on a day whose rate is not given.
      cost: null,
      // Positions are always in dollars, also in an account in pounds.
      value: gain == null ? null : await inPence(addDecimals([amount, gain.pnL]), 'USD', rate),
    });
  }
  const { accountTotalValue, accountAvailableCash, accountFrozenCash } = accountTotals;
  const total = await inPence(accountTotalValue, accountCurrency, rate);
  // Money set aside for an order is still money.
  const cash = addDecimals([accountAvailableCash, accountFrozenCash]);
  return [
    {
      externalId: String(me.realCid),
      name: NAME,
      institution: ID,
      data: {
        currency: POUNDS,
        ...(total === null
          ? {}
          : { values: [{ date, total, cash: await inPence(cash, accountCurrency, rate) }] }),
        holdings: { date, items: mergeHoldings(ID, items) },
      },
    },
  ];
}

export const etoro: Connector = {
  id: ID,
  name: NAME,
  usualType: 'general',
  untested: true,
  credentials: [
    { key: 'apiKey', label: 'Public API key', secret: true },
    { key: 'userKey', label: 'User key', secret: true },
  ],
  steps: [
    'Sign in to eToro and open Settings, Trading, API Key Management.',
    'Press Create New Key. Choose the environment Real and the permission Read, and no other.',
    'Enter the code that eToro sends to your phone, and copy both keys.',
    'eToro does not list your deposits. Add what you paid in and took out by hand, or it counts as growth. Leveraged trades count in the value, but are not listed as holdings.',
  ],
  readNow,
};
