import { BillInput, londonDay } from '@finance/core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps } from '../app';
import { addBill, changeBill, deleteBill, readBills } from '../db/bills';
import { notFound } from '../http/errors';
import { readBody, readParam } from '../http/request';

const Id = z.uuid();

/** Bills and regular income, and what the accounts should hold after them. */
export function billRoutes({ db, now }: AppDeps) {
  return new Hono()
    .get('/', async (c) => c.json(await readBills(db, londonDay(now()))))
    .post('/', async (c) => {
      const id = await addBill(db, await readBody(c, BillInput));
      if (id === null) throw notFound();
      return c.json({ id }, 201);
    })
    .put('/:id', async (c) => {
      const id = readParam(c, 'id', Id);
      if (!(await changeBill(db, id, await readBody(c, BillInput)))) throw notFound();
      return c.body(null, 204);
    })
    .delete('/:id', async (c) => {
      if (!(await deleteBill(db, readParam(c, 'id', Id)))) throw notFound();
      return c.body(null, 204);
    });
}
