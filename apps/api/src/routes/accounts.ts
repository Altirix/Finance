import { AccountChange, IsoDay, londonDay, NewAccount, ValueChange } from '@finance/core';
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
} from '../db/accounts';
import { readAccountGrowth } from '../db/growth';
import { notFound, Refusal } from '../http/errors';
import { readBody, readParam, readQuery } from '../http/request';

const Id = z.uuid();

export function accountRoutes({ db, now }: AppDeps) {
  const refuseFuture = (date: string) => {
    if (date > londonDay(now())) {
      throw new Refusal(422, 'date_in_future', 'The date is in the future.');
    }
  };

  return new Hono()
    .get('/', async (c) => c.json({ accounts: await listAccounts(db) }))
    .post('/', async (c) => {
      const input = await readBody(c, NewAccount);
      refuseFuture(input.value.date);
      return c.json({ id: await createAccount(db, input) }, 201);
    })
    .get('/:id', async (c) => {
      const detail = await readAccount(db, readParam(c, 'id', Id));
      if (detail === null) throw notFound();
      return c.json(detail);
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
      refuseFuture(date);
      if (!(await setManualValue(db, id, date, amount))) throw notFound();
      return c.body(null, 204);
    })
    .delete('/:id/values/:date', async (c) => {
      const removed = await deleteValue(db, readParam(c, 'id', Id), readParam(c, 'date', IsoDay));
      if (!removed) throw notFound();
      return c.body(null, 204);
    });
}
