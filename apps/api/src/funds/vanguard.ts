import { compactLines, IsoDay, type FundLine, type LineKind } from '@finance/core';
import { z } from 'zod';
import { readAnswer, send, sendForText } from '../providers/http';
import { ConnectorError } from '../providers/types';
import {
  countryOf,
  isSwap,
  sectorOf,
  weightOf,
  type FundContext,
  type FundManager,
} from './source';

/*
 * Every fund and ETF of Vanguard UK, from the addresses that vanguard.co.uk itself reads. They
 * need no key and are not documented. The lists are of the end of the last month.
 */

const NAME = 'Vanguard';
const SITE = 'https://www.vanguard.co.uk';
/** The page of all funds: a script in it names their ids. */
const FUNDS_PAGE = `${SITE}/uk-fund-directory/product`;
const PORT_IDS = /"portIds":"([\w,]+)"/;

const FUNDS_QUERY = `query FundsQuery($portIds: [String!]!) {
  funds(portIds: $portIds) { portId profile { identifiers(altIds: ["ISIN"]) { altIdValue } } }
}`;
const LINES_QUERY = `query HoldingsQuery($portIds: [String!], $lastItemKey: String) {
  borHoldings(portIds: $portIds) {
    holdings(limit: 1500, lastItemKey: $lastItemKey) {
      items {
        issuerName securityLongDescription isin securityType marketValuePercentage effectiveDate
        bloombergIsoCountry gicsSectorDescription
      }
      lastItemKey
    }
  }
}`;
const MAX_PAGES = 20;

const Funds = z.object({
  data: z.object({
    funds: z.array(
      z.object({
        portId: z.string(),
        profile: z
          .object({
            identifiers: z.array(z.object({ altIdValue: z.string().nullish() })).nullish(),
          })
          .nullish(),
      }),
    ),
  }),
});
const Line = z.object({
  issuerName: z.string().nullish(),
  securityLongDescription: z.string().nullish(),
  isin: z.string().nullish(),
  securityType: z.string().nullish(),
  marketValuePercentage: z.number().nullish(),
  effectiveDate: IsoDay,
  bloombergIsoCountry: z.string().nullish(),
  gicsSectorDescription: z.string().nullish(),
});
const Lines = z.object({
  data: z.object({
    borHoldings: z.array(
      z.object({
        holdings: z.object({ items: z.array(Line), lastItemKey: z.string().nullish() }).nullish(),
      }),
    ),
  }),
});

/** The type is a group and a kind: "EQ.STOCK", "FI.CORP", "MF.MF". */
function kindOf(type: string): LineKind {
  if (type.startsWith('MF.') || type === 'EQ.ETF') return 'fund';
  if (type.startsWith('EQ.')) return 'share';
  if (type.startsWith('FI.')) return 'bond';
  return type.startsWith('MM.') || type === 'CRNY' ? 'cash' : 'other';
}

const toLine = (item: z.infer<typeof Line>): FundLine => ({
  kind: kindOf(item.securityType ?? ''),
  name: item.issuerName ?? item.securityLongDescription ?? '',
  isin: item.isin ?? null,
  country: countryOf(item.bloombergIsoCountry),
  sector: sectorOf(item.gicsSectorDescription),
  weight: weightOf(item.marketValuePercentage ?? 0),
});

export function vanguard(context: FundContext): FundManager {
  const ask = async <T>(query: string, variables: object, schema: z.ZodType<T>, what: string) => {
    const { status, body } = await send(context, NAME, `${SITE}/gpx/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Consumer-ID': 'uk0' },
      body: JSON.stringify({ query, variables }),
    });
    if (status !== 200) throw new ConnectorError('unexpected', `${NAME} answered ${status}`);
    return readAnswer(schema, body, `Vanguard ${what}`);
  };
  /** The id of each fund by its ISIN. */
  const readFunds = async () => {
    const page = await sendForText(context, NAME, FUNDS_PAGE);
    const portIds = PORT_IDS.exec(page.text)?.[1]?.split(',');
    if (portIds === undefined) {
      throw new ConnectorError('unexpected', 'Vanguard funds: no ids on the page');
    }
    const { funds } = (await ask(FUNDS_QUERY, { portIds }, Funds, 'funds')).data;
    return new Map(
      funds.flatMap(({ portId, profile }) =>
        (profile?.identifiers ?? []).map((id) => [id.altIdValue, portId] as const),
      ),
    );
  };
  let funds: ReturnType<typeof readFunds> | undefined;
  return {
    async read(isin) {
      funds ??= readFunds();
      const portId = (await funds).get(isin);
      if (portId === undefined) return null;
      const items: z.infer<typeof Line>[] = [];
      let lastItemKey: string | null = null;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const variables: object = { portIds: [portId], lastItemKey };
        const { data }: z.infer<typeof Lines> = await ask(
          LINES_QUERY,
          variables,
          Lines,
          'holdings',
        );
        const part = data.borHoldings[0]?.holdings;
        items.push(...(part?.items ?? []));
        lastItemKey = part?.lastItemKey ?? null;
        if (lastItemKey === null) break;
      }
      // A part of a list must never pass for the whole.
      if (lastItemKey !== null) {
        throw new ConnectorError('unexpected', 'Vanguard holdings: too many pages');
      }
      const lines = items.map(toLine);
      const [first] = items;
      return first === undefined || isSwap(lines)
        ? null
        : { asOf: first.effectiveDate, lines: compactLines(lines) };
    },
  };
}
