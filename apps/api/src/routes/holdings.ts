import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps } from '../app';
import { listPositions, readInstrument } from '../db/holdings';
import { notFound } from '../http/errors';
import { readParam } from '../http/request';

export function holdingRoutes({ db }: AppDeps) {
  return new Hono()
    .get('/', async (c) => c.json({ positions: await listPositions(db) }))
    .get('/:id', async (c) => {
      const detail = await readInstrument(db, readParam(c, 'id', z.uuid()));
      if (detail === null) throw notFound();
      return c.json(detail);
    });
}
