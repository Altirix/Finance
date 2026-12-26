import { AccountChange, IsoDay, NewAccount, NewValues, ValueChange } from '@finance/core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps } from '../app';
import {
  changeAccount,
  createAccount,
  deleteAccount,
  deleteValue,
  listAccounts,
  readAccount,
  setManualValue,
  setManualValues,
} from '../db/accounts';
import { dismissGap, readGap } from '../db/gaps';
import { readAccountGrowth } from '../db/growth';
import { notFound } from '../http/errors';
import { readBody, readParam, readQuery, refuseFuture } from '../http/request';

const Id = z.uuid();

export function accountRoutes({ db, now, connections }: AppDeps) {
  return new Hono()
    .get('/', async (c) => c.json({ accounts: await listAccounts(db) }))
    .post('/', async (c) => {
      const input = await readBody(c, NewAccount);
      if (input.value !== undefined) refuseFuture(input.value.date, now());
      return c.json({ id: await createAccount(db, input) }, 201);
    })
    .post('/values', async (c) => {
      const input = await readBody(c, NewValues);
      refuseFuture(input.date, now());
      if (!(await setManualValues(db, input))) throw notFound();
      return c.body(null, 204);
    })
    .get('/:id', async (c) => {
      const id = readParam(c, 'id', Id);
      const detail = await readAccount(db, id);
      if (detail === null) throw notFound();
      return c.json({ ...detail, gap: await readGap(db, id, connections.isReading) });
    })
    .post('/:id/gap/dismiss', async (c) => {
      if (!(await dismissGap(db, readParam(c, 'id', Id)))) throw notFound();
      return c.body(null, 204);
    })
    .get('/:id/growth', async (c) => {
      const id = readParam(c, 'id', Id);
      const answer = await readAccountGrowth(db, id, readQuery(c, 'from', IsoDay));
      if (answer === null) throw notFound();
      return c.json(answer);
    })
    .patch('/:id', async (c) => {
      const id = readParam(c, 'id', Id);
      if (!(await changeAccount(db, id, await readBody(c, AccountChange)))) throw notFound();
      return c.body(null, 204);
    })
    .delete('/:id', async (c) => {
      if (!(await deleteAccount(db, readParam(c, 'id', Id)))) throw notFound();
      return c.body(null, 204);
    })
    .put('/:id/values/:date', async (c) => {
      const id = readParam(c, 'id', Id);
      const date = readParam(c, 'date', IsoDay);
      const { amount } = await readBody(c, ValueChange);
      refuseFuture(date, now());
      if (!(await setManualValue(db, id, date, amount))) throw notFound();
      return c.body(null, 204);
    })
    .delete('/:id/values/:date', async (c) => {
      const removed = await deleteValue(db, readParam(c, 'id', Id), readParam(c, 'date', IsoDay));
      if (!removed) throw notFound();
      return c.body(null, 204);
    });
}
