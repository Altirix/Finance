import { MAX_SAVERS, type SaverInput, type SaverMoneyInput } from '@finance/core';
import { expect, it } from 'vitest';
import { openSignedIn, openTestDb } from './support';

const SAVER: SaverInput = {
  name: 'Sample saver',
  rate: '6.25',
  monthlyMax: 20_000,
  monthlyMin: 2_500,
  withdrawals: false,
  termMonths: 12,
  opened: null,
};
const MONEY: SaverMoneyInput = {
  available: 100_000,
  monthly: 20_000,
  easyRate: '4.5',
  easyTaxFree: true,
  taxBand: 'higher',
};

it('keeps the money and the savers', async () => {
  const { send } = await openSignedIn(await openTestDb());
  expect((await send('GET', '/savers')).json).toEqual({ money: null, savers: [] });

  expect((await send('PUT', '/savers/money', { ...MONEY, taxBand: null })).status).toBe(204);
  expect((await send('PUT', '/savers/money', MONEY)).status).toBe(204);
  const { status, json } = await send('POST', '/savers', SAVER);
  expect(status).toBe(201);
  const { id } = json as { id: string };
  expect((await send('GET', '/savers')).json).toEqual({ money: MONEY, savers: [{ id, ...SAVER }] });

  const opened = { endsOn: '2027-06-01', balance: 5_000, paidMonth: '2026-12' };
  expect((await send('PUT', `/savers/${id}`, { ...SAVER, opened })).status).toBe(204);
  expect((await send('GET', '/savers')).json).toMatchObject({ savers: [{ opened }] });

  expect((await send('DELETE', `/savers/${id}`)).status).toBe(204);
  expect((await send('DELETE', `/savers/${id}`)).status).toBe(404);
  expect((await send('PUT', `/savers/${id}`, SAVER)).status).toBe(404);
});

it('refuses what cannot be right', async () => {
  const { send } = await openSignedIn(await openTestDb());
  for (const wrong of [
    { rate: '6.255' },
    { rate: '-1' },
    { monthlyMax: 0 },
    { monthlyMin: 20_001 },
    { termMonths: 0 },
    { opened: { endsOn: '2027-06-01', balance: 0, paidMonth: '2026-13' } },
  ]) {
    expect((await send('POST', '/savers', { ...SAVER, ...wrong })).status).toBe(400);
  }
  for (let i = 0; i < MAX_SAVERS; i += 1) await send('POST', '/savers', SAVER);
  expect((await send('POST', '/savers', SAVER)).json).toMatchObject({
    error: { code: 'too_many_savers' },
  });
});
