import { ForecastInput } from '@finance/core';
import { Hono } from 'hono';
import type { AppDeps } from '../app';
import { readForecastPlan, setForecastPlan } from '../db/forecast';
import { readBody } from '../http/request';

/** What the forecast starts from. The app works the futures out itself (core forecast.ts). */
export function forecastRoutes({ db }: AppDeps) {
  return new Hono()
    .get('/', async (c) => c.json(await readForecastPlan(db)))
    .put('/', async (c) => {
      await setForecastPlan(db, await readBody(c, ForecastInput));
      return c.body(null, 204);
    });
}
