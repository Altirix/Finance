import { CategoryRuleInput, IsoMonth, londonDay, PaymentCategoryChange } from '@finance/core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps } from '../app';
import { chooseCategory, deleteRule, readRules, readSpending, setRule } from '../db/spending';
import { notFound } from '../http/errors';
import { readBody, readParam } from '../http/request';

const Id = z.uuid();

/** What the bank accounts paid, by month, and the rules that sort it. */
export function spendingRoutes({ db, now }: AppDeps) {
  return new Hono()
    .get('/', async (c) => {
      const today = londonDay(now());
      return c.json(await readSpending(db, today.slice(0, 7), today));
    })
    .get('/rules', async (c) => c.json({ rules: await readRules(db) }))
    .post('/rules', async (c) => {
      await setRule(db, await readBody(c, CategoryRuleInput));
      return c.body(null, 204);
    })
    .delete('/rules/:id', async (c) => {
      if (!(await deleteRule(db, readParam(c, 'id', Id)))) throw notFound();
      return c.body(null, 204);
    })
    .put('/payments/:id', async (c) => {
      const id = readParam(c, 'id', Id);
      const { category } = await readBody(c, PaymentCategoryChange);
      if (!(await chooseCategory(db, id, category))) throw notFound();
      return c.body(null, 204);
    })
    .get('/:month', async (c) =>
      c.json(await readSpending(db, readParam(c, 'month', IsoMonth), londonDay(now()))),
    );
}
