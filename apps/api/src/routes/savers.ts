import { SaverInput, SaverMoneyInput } from '@finance/core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps } from '../app';
import { addSaver, changeSaver, deleteSaver, readSavers, setSaverMoney } from '../db/savers';
import { notFound, Refusal } from '../http/errors';
import { readBody, readParam } from '../http/request';

const Id = z.uuid();

/** Regular savers and the money for them. The app works the plan out from these (core savers.ts). */
export function saverRoutes({ db }: AppDeps) {
  return new Hono()
    .get('/', async (c) => c.json(await readSavers(db)))
    .post('/', async (c) => {
      const id = await addSaver(db, await readBody(c, SaverInput));
      if (id === null) throw new Refusal(422, 'too_many_savers', 'There are too many savers.');
      return c.json({ id }, 201);
    })
    .put('/money', async (c) => {
      await setSaverMoney(db, await readBody(c, SaverMoneyInput));
      return c.body(null, 204);
    })
    .put('/:id', async (c) => {
      const id = readParam(c, 'id', Id);
      if (!(await changeSaver(db, id, await readBody(c, SaverInput)))) throw notFound();
      return c.body(null, 204);
    })
    .delete('/:id', async (c) => {
      if (!(await deleteSaver(db, readParam(c, 'id', Id)))) throw notFound();
      return c.body(null, 204);
    });
}
