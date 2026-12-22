import type { Log } from '../log';
import { safeErrorLabel } from '../security/safe-error';

const EVERY_MS = 5 * 60_000;

/**
 * The app's one timer: runs every job at the start and then every five minutes. Each job decides
 * for itself what is due, so a server that was off catches up when it starts.
 */
export function startDailyUpdate(options: { log: Log; jobs: readonly (() => Promise<void>)[] }) {
  const { log, jobs } = options;
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    for (const job of jobs) {
      await job().catch((err: unknown) =>
        log('error', `a daily job failed: ${safeErrorLabel(err)}`),
      );
    }
    busy = false;
  };
  void run();
  const timer = setInterval(() => void run(), EVERY_MS);
  return { stop: () => clearInterval(timer) };
}
