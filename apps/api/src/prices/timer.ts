import { londonHour } from '@finance/core';
import { safeErrorLabel } from '../security/safe-error';
import { updatePrices, type PriceDeps } from './update';

const HOUR_MS = 3_600_000;
/** The price service has the closing prices of the evening before by then. */
const FIRST_HOUR = 6;

/**
 * The daily price job. Call it as often as wanted: it works at most once an hour and from the
 * morning on. The price service counts failed requests too, so a failure also waits for the hour.
 */
export function priceJob(deps: PriceDeps): () => Promise<void> {
  let last: number | null = null;
  return async () => {
    const now = deps.now();
    if (londonHour(now) < FIRST_HOUR) return;
    if (last !== null && now.getTime() - last < HOUR_MS) return;
    last = now.getTime();
    await updatePrices(deps);
  };
}

const CHECK_MS = 5 * 60_000;

export function startPriceTimer(deps: PriceDeps): void {
  const job = priceJob(deps);
  const run = () => {
    job().catch((error: unknown) =>
      deps.log('error', `price update failed: ${safeErrorLabel(error)}`),
    );
  };
  run();
  setInterval(run, CHECK_MS).unref();
}
