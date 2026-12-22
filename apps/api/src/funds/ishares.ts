import { compactLines, isIsoDay, type FundLine, type LineKind } from '@finance/core';
import { z } from 'zod';
import { readAnswer, send } from '../providers/http';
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
 * iShares ETFs, from the addresses that the fund pages of blackrock.com/uk read. They need no key
 * and are not documented. BlackRock's other funds publish their ten largest holdings only.
 */

const NAME = 'iShares';
const SITE = 'https://www.blackrock.com/varnish-api';
const FUNDS = `${SITE}/blk-product-screener-server/api/v1/product-screener/product-data?${new URLSearchParams(
  { country: 'gb', language: 'en', siteName: 'uk-one', userType: 'individual' },
)}`;
const holdingsUrl = (portfolioId: string) =>
  `${SITE}/uk-retail01-product-data/product-data/api/v2/get-product-data?${new URLSearchParams({
    appSubType: 'ISHARES',
    appType: 'PRODUCT_PAGE',
    component: 'holdings',
    locale: 'en_GB',
    portfolioId,
    targetSite: 'ishares-uk',
    userType: 'individual',
    excludeContent: 'true',
    includeConfig: 'false',
  })}`;

/** Some values come as `{ r: raw, d: as shown }`. */
const plain = (value: unknown): unknown =>
  typeof value === 'object' && value !== null && 'r' in value ? value.r : value;
const Text = z.preprocess(plain, z.string());
const Funds = z.record(
  z.string(),
  z.object({
    isin: Text.optional().catch(undefined),
    fundName: Text,
    portfolioId: z.preprocess(plain, z.coerce.string().regex(/^\d+$/)),
  }),
);

const column = <T extends z.ZodType>(item: T) => z.object({ value: z.array(item.nullable()) });
const Points = z.object({
  asOfDate: z.object({ value: z.coerce.string() }),
  issueName: column(z.string()),
  holdingPercent: column(z.number()),
  assetClass: column(z.string()),
  isin: column(z.string()),
  countryOfRisk: column(z.string()),
  sectorName: column(z.string()),
});
/** `all` is missing for a fund that publishes only its largest holdings. */
const Holdings = z.object({
  componentsByNameMap: z.object({
    holdings: z.object({
      containersByNameMap: z.object({
        all: z.object({ dataPointsByNameMap: Points }).optional(),
      }),
    }),
  }),
});

const KINDS: ReadonlyMap<string, LineKind> = new Map([
  ['Equity', 'share'],
  ['Fixed Income', 'bond'],
  ['Money Market', 'cash'],
  ['Cash', 'cash'],
  ['Cash Collateral and Margins', 'cash'],
  ['FX', 'cash'],
]);

export function ishares(context: FundContext): FundManager {
  let funds: Promise<z.infer<typeof Funds>> | undefined;
  const readFunds = async () => {
    const { status, body } = await send(context, NAME, FUNDS);
    if (status !== 200) throw new ConnectorError('unexpected', `${NAME} answered ${status}`);
    return readAnswer(Funds, body, 'iShares funds');
  };
  return {
    async read(isin) {
      funds ??= readFunds();
      const fund = Object.values(await funds).find((f) => f.isin === isin);
      if (fund === undefined || !fund.fundName.includes('ETF') || /swap/i.test(fund.fundName)) {
        return null;
      }
      const { status, body } = await send(context, NAME, holdingsUrl(fund.portfolioId));
      if (status !== 200) throw new ConnectorError('unexpected', `${NAME} answered ${status}`);
      const { all } = readAnswer(Holdings, body, 'iShares holdings').componentsByNameMap.holdings
        .containersByNameMap;
      if (all === undefined) return null;
      const points = all.dataPointsByNameMap;
      const asOf = points.asOfDate.value.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
      if (!isIsoDay(asOf)) throw new ConnectorError('unexpected', 'iShares holdings: no date');
      const lines = points.issueName.value.flatMap((name, i): FundLine[] => {
        const weight = points.holdingPercent.value[i] ?? null;
        if (weight === null || name === null) return [];
        return [
          {
            kind: KINDS.get(points.assetClass.value[i] ?? '') ?? 'other',
            name,
            isin: points.isin.value[i] ?? null,
            country: countryOf(points.countryOfRisk.value[i]),
            sector: sectorOf(points.sectorName.value[i]),
            weight: weightOf(weight),
          },
        ];
      });
      return lines.length === 0 || isSwap(lines) ? null : { asOf, lines: compactLines(lines) };
    },
  };
}
