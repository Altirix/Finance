import { londonHour } from '@finance/core';
import { safeErrorLabel } from '../security/safe-error';
import { updatePrices, type PriceDeps } from './update';

const HOUR_MS = 3_600_000;
/** The price service has the closing prices of the evening before by then. */
const FIRST_HOUR = 6;

/** Updates the prices now and every hour from the morning on. A day's work is done once. */
export function startPriceTimer(deps: PriceDeps): void {
  let running = false;
  const run = () => {
    if (running || londonHour(deps.now()) < FIRST_HOUR) return;
    running = true;
    updatePrices(deps)
      .catch((error: unknown) => deps.log('error', `price update failed: ${safeErrorLabel(error)}`))
      .finally(() => {
        running = false;
      });
  };
  run();
  setInterval(run, HOUR_MS).unref();
}
