import { expect, it } from 'vitest';
import { openSignedIn, openTestDb, SAMPLE_PLAN } from './support';

it('keeps one plan', async () => {
  const { send } = await openSignedIn(await openTestDb());
  expect((await send('GET', '/forecast')).json).toEqual({ plan: null });
  expect((await send('PUT', '/forecast', SAMPLE_PLAN)).status).toBe(204);
  expect((await send('GET', '/forecast')).json).toEqual({ plan: SAMPLE_PLAN });
  const later = {
    ...SAMPLE_PLAN,
    stopAge: 65,
    growth: '3.25',
    countCrypto: true,
    scottishTax: true,
  };
  expect((await send('PUT', '/forecast', later)).status).toBe(204);
  expect((await send('GET', '/forecast')).json).toEqual({ plan: later });
});

it('refuses what cannot be right', async () => {
  const { send } = await openSignedIn(await openTestDb());
  for (const wrong of [
    { bornOn: '1985-02-30' },
    { stopAge: 95 },
    { stopAge: 60.5 },
    { untilAge: 111 },
    { spending: -1 },
    { growth: '20.01' },
    { swing: '60.01' },
  ]) {
    expect((await send('PUT', '/forecast', { ...SAMPLE_PLAN, ...wrong })).status).toBe(400);
  }
});
