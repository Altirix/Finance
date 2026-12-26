import { addDays, divideDecimals, isIsoDay } from '@finance/core';
import { readCsv } from '../providers/csv';
import { sendForText } from '../providers/http';
import { decimalText, isNegative, isZero } from '../providers/numbers';
import { ConnectorError, FileProblem } from '../providers/types';

/*
 * The European Central Bank's daily rates (https://data.ecb.europa.eu/help/api/data), from 1999
 * on and without a key. One request gives all the days, so years of orders are turned into pounds
 * while the person waits.
 */

const ORIGIN = 'https://data-api.ecb.europa.eu';
const NAME = 'The European Central Bank';
/** It gives no rate on weekends and holidays: the one before then counts. */
const MAX_AGE_DAYS = 7;

/** What one unit of a currency was worth in pounds on a day. Null when nothing says. */
export type DayRate = (day: string) => string | null;

/** How much one euro bought, by currency and day. */
function readRates(text: string): Map<string, string> {
  const perEuro = new Map<string, string>();
  for (const row of readCsv(new TextEncoder().encode(text)).rows) {
    const day = row.cell('TIME_PERIOD');
    const rate = decimalText(row.cell('OBS_VALUE'));
    if (!isIsoDay(day) || rate === null || isZero(rate) || isNegative(rate)) continue;
    perEuro.set(`${row.cell('CURRENCY')} ${day}`, rate);
  }
  return perEuro;
}

/** Throws `ConnectorError`. */
export async function poundRates(
  fetchIt: typeof fetch,
  currency: string,
  from: string,
  to: string,
): Promise<DayRate> {
  const query = new URLSearchParams({
    startPeriod: addDays(from, -MAX_AGE_DAYS),
    endPeriod: to,
    detail: 'dataonly',
    format: 'csvdata',
  });
  const url = `${ORIGIN}/service/data/EXR/D.${currency}+GBP.EUR.SP00.A?${query}`;
  const net = { fetch: fetchIt, signal: new AbortController().signal };
  const { status, text } = await sendForText(net, NAME, url);
  if (status !== 200) throw new ConnectorError('unexpected', `${NAME} answered ${status}`);
  let perEuro: Map<string, string>;
  try {
    perEuro = readRates(text);
  } catch (error) {
    if (!(error instanceof FileProblem)) throw error;
    throw new ConnectorError('unexpected', `${NAME} gave no rates`);
  }
  return (day) => {
    for (let age = 0; age <= MAX_AGE_DAYS; age += 1) {
      const on = addDays(day, -age);
      const theirs = perEuro.get(`${currency} ${on}`);
      const pounds = perEuro.get(`GBP ${on}`);
      if (theirs !== undefined && pounds !== undefined) return divideDecimals(pounds, theirs);
    }
    return null;
  };
}
