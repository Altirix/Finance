import { londonDay, NewPayments, NewTransfer, PaymentChange } from '@finance/core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps } from '../app';
import { readPaidHistory } from '../db/paid';
import {
  addPayments,
  addTransfer,
  changePayment,
  deletePayment,
  listPayments,
} from '../db/payments';
import { notFound, Refusal } from '../http/errors';
import { readBody, readParam, refuseFuture } from '../http/request';

const Id = z.uuid();

/** Mounted under `/accounts/:id/payments`. */
export function paymentRoutes({ db, now }: AppDeps) {
  return new Hono()
    .get('/', async (c) => {
      const payments = await listPayments(db, readParam(c, 'id', Id));
      if (payments === null) throw notFound();
      return c.json({ payments });
    })
    .post('/', async (c) => {
      const id = readParam(c, 'id', Id);
      const input = await readBody(c, NewPayments);
      refuseFuture(input.date, now());
      if (!(await addPayments(db, id, input))) throw notFound();
      return c.body(null, 204);
    })
    .put('/:paymentId', async (c) => {
      const id = readParam(c, 'id', Id);
      const paymentId = readParam(c, 'paymentId', Id);
      const change = await readBody(c, PaymentChange);
      refuseFuture(change.date, now());
      if (!(await changePayment(db, id, paymentId, change))) throw notFound();
      return c.body(null, 204);
    })
    .delete('/:paymentId', async (c) => {
      const removed = await deletePayment(
        db,
        readParam(c, 'id', Id),
        readParam(c, 'paymentId', Id),
      );
      if (!removed) throw notFound();
      return c.body(null, 204);
    });
}

/** Every account's payments by tax year. */
export function paidRoutes({ db, now }: AppDeps) {
  return new Hono().get('/', async (c) => c.json(await readPaidHistory(db, londonDay(now()))));
}

export function transferRoutes({ db, now }: AppDeps) {
  return new Hono().post('/', async (c) => {
    const input = await readBody(c, NewTransfer);
    for (const side of [input.from, input.to]) {
      if (side !== null) refuseFuture(side.date, now());
    }
    const result = await addTransfer(db, input);
    if (result === 'not_found') throw notFound();
    if (result === 'mismatch') {
      throw new Refusal(422, 'transfer_mismatch', 'Money cannot transfer between these accounts.');
    }
    return c.body(null, 204);
  });
}
