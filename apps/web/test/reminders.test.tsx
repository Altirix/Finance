import { addDays, type Reminder } from '@finance/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { today } from '../src/components/dates';
import { installFakeApi } from './fake-api';

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

const ID = '00000000-0000-4000-8000-000000000001';

function openOverview(reminders: Reminder[]) {
  const { state, add } = installFakeApi();
  add({
    name: 'Everyday',
    institution: 'other',
    type: 'current',
    currency: 'GBP',
    value: { date: today(), amount: 10_000 },
  });
  state.reminders = reminders;
  render(<App router={createMemoryRouter(routes, { initialEntries: ['/overview'] })} />);
  return { state, user: userEvent.setup() };
}

it('shows no reminders when there are none', async () => {
  openOverview([]);
  expect(await screen.findByText('Total value')).toBeVisible();
  expect(screen.queryByText('Reminders')).toBeNull();
});

it('leads from each reminder to where it is dealt with', async () => {
  const date = addDays(today(), 5);
  const { user } = openOverview([
    { kind: 'connection_stopped', connectionId: ID, name: 'Kraken' },
    { kind: 'sign_in_ending', connectionId: ID, name: 'Sample Bank', date: today() },
    {
      kind: 'bill_short',
      accountId: ID,
      account: 'Everyday',
      bill: 'Rent',
      short: 30_000,
      currency: 'GBP',
      date,
    },
    { kind: 'saver_ending', saverId: ID, name: 'Old saver', date: addDays(today(), -1) },
    { kind: 'saver_ending', saverId: ID, name: 'Open saver', date },
    { kind: 'isa_left', left: 500_000, date },
    { kind: 'lifetime_isa_left', left: 100_000, date },
    { kind: 'history_missing', accountId: ID, account: 'Sample ISA' },
  ]);
  const list = within(await screen.findByRole('region', { name: 'Reminders' }));
  expect(list.getAllByRole('link')).toHaveLength(3);
  await user.click(list.getByRole('button', { name: 'Show all 8' }));
  const connection = `/more/connections/${ID}`;
  for (const [name, to] of [
    [/^Kraken has stopped updating/, connection],
    [/^Sign in to Sample Bank againToday · It stops/, connection],
    [/^Everyday will not cover Rent.*300\.00 too little/, '/more/bills'],
    [/^Old saver has ended/, '/more/savers'],
    [/^Open saver ends/, '/more/savers'],
    [/5,000\.00 of ISA allowance left/, '/tax'],
    [/1,000\.00 of Lifetime ISA allowance left.*bonus of .*250\.00/, '/tax'],
    [/^Sample ISA has missing history/, `/accounts/${ID}/import`],
  ] as const) {
    expect(list.getByRole('link', { name })).toHaveAttribute('href', to);
  }
});

it('reads the reminders again once a bill has changed', async () => {
  const { state, user } = openOverview([
    {
      kind: 'bill_short',
      accountId: ID,
      account: 'Everyday',
      bill: 'Rent',
      short: 100,
      currency: 'GBP',
      date: today(),
    },
  ]);
  const rent = await screen.findByRole('link', { name: /^Everyday will not cover/ });
  const [accountId = ''] = state.accounts.keys();
  state.bills = [
    {
      id: ID,
      accountId,
      name: 'Rent',
      amount: -10_100,
      every: 'month',
      startsOn: today(),
      text: 'Rent',
    },
  ];
  await user.click(rent);
  const all = within(await screen.findByRole('region', { name: /All bills/ }));
  await user.click(all.getByRole('button', { name: /^Rent/ }));
  state.reminders = [];
  await user.click(screen.getByRole('button', { name: 'Remove this bill' }));
  await screen.findByText('Bill removed.');
  await user.click(screen.getByRole('link', { name: 'Overview' }));
  expect(await screen.findByText('Total value')).toBeVisible();
  expect(screen.queryByText('Reminders')).toBeNull();
});
