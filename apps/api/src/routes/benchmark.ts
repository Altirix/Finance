import { BenchmarkChange, IsoDay } from '@finance/core';
import { Hono } from 'hono';
import type { AppDeps } from '../app';
import { readBody, readQuery } from '../http/request';
import { chooseBenchmark, readBenchmark, updateBenchmark } from '../prices/benchmark';
import { safeErrorLabel } from '../security/safe-error';

/** The investments beside an index, and which index that is. */
export function benchmarkRoutes(deps: AppDeps) {
  const { db, log, prices } = deps;
  return new Hono()
    .get('/', async (c) =>
      c.json(await readBenchmark(db, readQuery(c, 'from', IsoDay), prices !== null)),
    )
    .put('/', async (c) => {
      const { benchmark } = await readBody(c, BenchmarkChange);
      await chooseBenchmark(db, benchmark);
      // The choice is stored by now, so a problem with prices must not fail the request.
      await updateBenchmark(deps).catch((error: unknown) =>
        log('error', `price update failed: ${safeErrorLabel(error)}`),
      );
      return c.body(null, 204);
    });
}
