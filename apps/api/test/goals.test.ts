import type { GoalInput, GoalList } from '@finance/core';
import { expect, it } from 'vitest';
import { changeAccount, createAccount, setManualValue } from '../src/db/accounts';
import { addPayments } from '../src/db/payments';
import { openSignedIn, openTestDb, SAMPLE_ACCOUNT } from './support';

const NOBODY = '00000000-0000-4000-8000-000000000009';
const GOAL: GoalInput = { name: 'Trip', target: 500_000, date: '2027-12-22', growth: '0' };

async function open() {
  const db = await openTestDb();
  const add = (name: string, type: 'isa_stocks' | 'savings' | 'mortgage') =>
    createAccount(db, {
      ...SAMPLE_ACCOUNT,
      name,
      type,
      value: { date: '2025-01-01', amount: 100_000 },
    });
  const { send } = await openSignedIn(db);
  const read = async () => ((await send('GET', '/goals')).json as GoalList).goals;
  const put = async (id: string, goal: unknown) =>
    (await send('PUT', `/goals/${id}`, { goal })).status;
  return { db, add, read, put };
}

it('keeps a goal and says how far it is', async () => {
  const { db, add, read, put } = await open();
  const isa = await add('ISA', 'isa_stocks');
  const savings = await add('Savings', 'savings');
  await setManualValue(db, isa, '2026-12-20', 200_000);
  await addPayments(db, isa, {
    date: '2026-06-01',
    payments: [{ kind: 'contribution', amount: 120_000 }],
  });
  expect(await read()).toEqual([]);
  expect(await put(isa, GOAL)).toBe(204);
  expect(await put(savings, { ...GOAL, name: 'Sooner', date: '2027-06-22' })).toBe(204);
  const [first, second] = await read();
  expect(first).toMatchObject({ accountId: savings, name: 'Sooner', value: 100_000, pace: 0 });
  expect(second).toEqual({
    ...GOAL,
    accountId: isa,
    currency: 'GBP',
    state: 'behind',
    value: 200_000,
    pace: 10_007,
    expected: 320_084,
    needed: 25_000,
    own: null,
    aboveLimit: false,
  });

  expect(await put(isa, { ...GOAL, target: 150_000, growth: '4.5' })).toBe(204);
  expect((await read())[1]).toMatchObject({ state: 'reached', target: 150_000, growth: '4.5' });
  expect(await put(isa, null)).toBe(204);
  expect(await read()).toHaveLength(1);
});

it('has goals only for accounts that hold money', async () => {
  const { db, add, read, put } = await open();
  expect(await put(await add('Mortgage', 'mortgage'), GOAL)).toBe(404);
  expect(await put(NOBODY, GOAL)).toBe(404);
  const isa = await add('ISA', 'isa_stocks');
  await put(isa, GOAL);
  await changeAccount(db, isa, {
    name: 'House',
    institution: 'other',
    type: 'home',
    flexible: false,
  });
  expect(await read()).toEqual([]);
});

it('refuses what cannot be right', async () => {
  const { add, put } = await open();
  const isa = await add('ISA', 'isa_stocks');
  for (const wrong of [
    { name: ' ' },
    { target: 0 },
    { date: '2027-02-30' },
    { growth: '21' },
    { growth: '-1' },
  ]) {
    expect(await put(isa, { ...GOAL, ...wrong })).toBe(400);
  }
});
