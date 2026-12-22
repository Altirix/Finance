import { GoalChange, londonDay } from '@finance/core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps } from '../app';
import { readGoals, setGoal } from '../db/goals';
import { notFound } from '../http/errors';
import { readBody, readParam } from '../http/request';

/** One goal for each account, by the account's id. */
export function goalRoutes({ db, now }: AppDeps) {
  return new Hono()
    .get('/', async (c) => c.json(await readGoals(db, londonDay(now()))))
    .put('/:id', async (c) => {
      const { goal } = await readBody(c, GoalChange);
      if (!(await setGoal(db, readParam(c, 'id', z.uuid()), goal))) throw notFound();
      return c.body(null, 204);
    });
}
