import { AccountFeeChange, FundChargeChange, londonDay } from '@finance/core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps } from '../app';
import { readFees, setAccountFee, setFundCharge } from '../db/fees';
import { notFound } from '../http/errors';
import { readBody, readParam } from '../http/request';

const Id = z.uuid();

/** What platforms and funds charge. The app adds it up itself (core fees.ts). */
export function feeRoutes({ db, now }: AppDeps) {
  return new Hono()
    .get('/', async (c) => c.json(await readFees(db, londonDay(now()))))
    .put('/accounts/:id', async (c) => {
      const { fee } = await readBody(c, AccountFeeChange);
      if (!(await setAccountFee(db, readParam(c, 'id', Id), fee))) throw notFound();
      return c.body(null, 204);
    })
    .put('/funds/:id', async (c) => {
      const { charge } = await readBody(c, FundChargeChange);
      if (!(await setFundCharge(db, readParam(c, 'id', Id), charge))) throw notFound();
      return c.body(null, 204);
    });
}
