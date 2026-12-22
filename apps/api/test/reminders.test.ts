import type { ReminderList } from '@finance/core';
import { expect, it } from 'vitest';
import { createAccount } from '../src/db/accounts';
import { addBill } from '../src/db/bills';
import { createConnection, updateConnection } from '../src/db/connections';
import { addSaver } from '../src/db/savers';
import { openSignedIn, openTestDb, SAMPLE_ACCOUNT } from './support';

const NOW = new Date('2027-03-20T12:00:00Z');

it('gathers what is due from the allowances, bills, savers and connections', async () => {
  const db = await openTestDb();
  const { send } = await openSignedIn(db, { now: () => NOW });
  const read = async () => ((await send('GET', '/reminders')).json as ReminderList).reminders;
  expect(await read()).toEqual([]);

  await createAccount(db, SAMPLE_ACCOUNT);
  const accountId = await createAccount(db, {
    ...SAMPLE_ACCOUNT,
    name: 'Everyday',
    type: 'current',
    value: { date: '2027-03-20', amount: 10_000 },
  });
  const rent = { accountId, name: 'Rent', amount: -40_000, text: 'Rent' };
  await addBill(db, { ...rent, every: 'month', startsOn: '2027-03-28' });
  const saverId = await addSaver(db, {
    name: 'Sample saver',
    rate: '6',
    monthlyMax: 20_000,
    monthlyMin: 0,
    withdrawals: true,
    termMonths: 12,
    opened: { endsOn: '2027-04-01', balance: 100, paidMonth: null },
  });
  const connectionId = '00000000-0000-4000-8000-000000000001';
  await createConnection(db, {
    id: connectionId,
    connector: 'enablebanking',
    name: 'Sample Bank',
    type: 'current',
    sealedCredentials: 'made up',
    accessEndsAt: new Date('2027-03-26T00:30:00Z'),
    accountId: null,
    manyAccounts: true,
    readAt: NOW,
    read: [],
  });

  const bank = { connectionId, name: 'Sample Bank' };
  const later = [
    {
      kind: 'bill_short',
      accountId,
      account: 'Everyday',
      bill: 'Rent',
      short: 30_000,
      currency: 'GBP',
      date: '2027-03-28',
    },
    { kind: 'saver_ending', saverId, name: 'Sample saver', date: '2027-04-01' },
    { kind: 'isa_left', left: 2_000_000, date: '2027-04-05' },
  ];
  expect(await read()).toEqual([{ kind: 'sign_in_ending', ...bank, date: '2027-03-26' }, ...later]);

  await updateConnection(db, connectionId, { lastProblem: 'consent_ended' });
  expect(await read()).toEqual([{ kind: 'connection_stopped', ...bank }, ...later]);
});
