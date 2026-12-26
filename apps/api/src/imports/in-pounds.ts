import { londonDay, multiplyDecimals } from '@finance/core';
import { poundRates, type DayRate } from '../prices/ecb';
import { minorOf, POUNDS } from '../providers/numbers';
import { FileProblem } from '../providers/types';
import { daysOf, type ReadFile } from './read-file';

/* A broker in dollars has its account in pounds here, so its files are turned into pounds too. */

/** The file in pounds, at the rate of each day. Prices of orders stay in their own currency. */
export function toPounds(file: ReadFile, rateOn: DayRate): ReadFile {
  const pence = (minor: number, day: string) => {
    const rate = rateOn(day);
    if (rate === null) {
      throw new FileProblem(`${file.name}: there is no exchange rate for ${day}.`);
    }
    return minorOf(multiplyDecimals(multiplyDecimals(String(minor), '0.01'), rate));
  };
  const { orders = [], cashFlows = [], ...data } = file.data;
  return {
    ...file,
    data: {
      ...data,
      currency: POUNDS,
      orders: orders.map((order) => {
        const day = londonDay(order.executedAt);
        const fees = order.fees === null ? null : pence(order.fees, day);
        return { ...order, total: pence(order.total, day), fees };
      }),
      cashFlows: cashFlows
        .map((flow) => ({ ...flow, amount: pence(flow.amount, flow.date) }))
        .filter((flow) => flow.amount !== 0),
    },
  };
}

/** Turns the files that are in dollars into pounds. Throws `ConnectorError`. */
export async function allInPounds(
  files: readonly ReadFile[],
  today: string,
  fetchIt: typeof fetch,
): Promise<ReadFile[]> {
  const days = files.filter((f) => f.data.currency === 'USD').map(daysOf);
  const [from] = days.flatMap((d) => d.from ?? []).sort();
  if (from === undefined || from > today) return [...files];
  const rateOn = await poundRates(fetchIt, 'USD', from, today);
  return files.map((file) => (file.data.currency === 'USD' ? toPounds(file, rateOn) : file));
}
