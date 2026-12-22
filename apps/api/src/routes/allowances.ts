import {
  EarlierLossesChange,
  limitsOf,
  londonDay,
  TaxBandChange,
  TaxYear,
  TaxYearChange,
  taxYearOf,
} from '@finance/core';
import { Hono, type Context } from 'hono';
import type { AppDeps } from '../app';
import { readAllowances, setEarlierLosses, setTaxBand, setTaxYear } from '../db/allowances';
import { notFound, Refusal } from '../http/errors';
import { readBody, readParam } from '../http/request';

export function allowanceRoutes({ db, now }: AppDeps) {
  const today = () => londonDay(now());
  const readYear = (c: Context) => {
    const year = readParam(c, 'year', TaxYear);
    if (year > taxYearOf(today())) throw notFound();
    return year;
  };
  return new Hono()
    .get('/', async (c) => c.json(await readAllowances(db, taxYearOf(today()), today())))
    .get('/:year', async (c) => c.json(await readAllowances(db, readYear(c), today())))
    .put('/:year', async (c) => {
      const year = readYear(c);
      const change = await readBody(c, TaxYearChange);
      // A total for the year still running would hide every payment made after it.
      if (change.pensionTotal !== null && year === taxYearOf(today())) {
        throw new Refusal(400, 'invalid_request', 'Check: pensionTotal');
      }
      const { limits } = limitsOf(year);
      const { taperedLimit } = change;
      if (
        taperedLimit !== null &&
        (taperedLimit < limits.pensionTaperedMin || taperedLimit > limits.pension)
      ) {
        throw new Refusal(422, 'tapered_limit_range', 'That is not a possible tapered allowance.');
      }
      await setTaxYear(db, year, change);
      return c.body(null, 204);
    })
    .put('/:year/tax-band', async (c) => {
      const year = readYear(c);
      await setTaxBand(db, year, (await readBody(c, TaxBandChange)).band);
      return c.body(null, 204);
    })
    .put('/:year/earlier-losses', async (c) => {
      const year = readYear(c);
      await setEarlierLosses(db, year, (await readBody(c, EarlierLossesChange)).amount);
      return c.body(null, 204);
    });
}
