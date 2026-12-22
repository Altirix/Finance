import { StandInChange } from '@finance/core';
import { Hono } from 'hono';
import type { AppDeps } from '../app';
import { readOverlap, setStandIn } from '../db/overlap';
import { notFound } from '../http/errors';
import { readBody } from '../http/request';

/** What is inside the funds, and which list to use for one that has none. */
export function overlapRoutes({ db }: AppDeps) {
  return new Hono()
    .get('/', async (c) => c.json(await readOverlap(db)))
    .put('/stand-in', async (c) => {
      if (!(await setStandIn(db, await readBody(c, StandInChange)))) throw notFound();
      return c.body(null, 204);
    });
}
