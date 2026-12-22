import { MixTargetChange } from '@finance/core';
import { Hono } from 'hono';
import type { AppDeps } from '../app';
import { readMix, setMixTarget } from '../db/mix';
import { readBody } from '../http/request';

/** What everything is in, and the split the person wants. The app compares them (core mix.ts). */
export function mixRoutes({ db }: AppDeps) {
  return new Hono()
    .get('/', async (c) => c.json(await readMix(db)))
    .put('/target', async (c) => {
      const { target } = await readBody(c, MixTargetChange);
      await setMixTarget(db, target);
      return c.body(null, 204);
    });
}
