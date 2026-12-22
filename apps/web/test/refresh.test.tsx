import type { Connection, NewAccount } from '@finance/core';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { connectionsChanged, queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { installFakeApi } from './fake-api';

const COINS: NewAccount = {
  name: 'Coins',
  institution: 'kraken',
  type: 'crypto',
  currency: 'GBP',
  value: { date: '2026-01-05', amount: 10_000 },
};
const PENSION: NewAccount = {
  name: 'Old pension',
  institution: 'mercer',
  type: 'pension_workplace',
  currency: 'GBP',
  value: { date: '2026-01-05', amount: 20_000 },
};

/** The accounts screen with an account that a connection reads. */
function start(options: { pension: boolean; connection?: Partial<Connection> }) {
  const { state, add } = installFakeApi();
  const id = add(COINS);
  const coins = state.accounts.get(id);
  if (coins === undefined) throw new Error('No account');
  const read = (date: string, amount: number) =>
    coins.values.push({ date, amount, source: 'connection' });
  read('2026-01-06', 10_000);
  if (options.pension) add(PENSION);
  state.connections = [
    {
      id: '7b0f4f0e-8a53-4d0c-9a70-3f1f0c7f6a11',
      connector: 'kraken',
      name: 'Kraken',
      accounts: [{ id, name: COINS.name }],
      lastReadAt: '2026-01-06T23:30:00.000Z',
      problem: null,
      reading: false,
      ...options.connection,
    },
  ];
  const change = (now: Partial<Connection>) =>
    act(async () => {
      state.connections = state.connections.map((c) => ({ ...c, ...now }));
      await connectionsChanged();
    });
  render(<App router={createMemoryRouter(routes, { initialEntries: ['/overview'] })} />);
  return { state, read, change, user: userEvent.setup() };
}

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

it('reads connected accounts, then shows the new value and says so', async () => {
  const { read, change, user } = start({ pension: false });
  await user.click(await screen.findByRole('button', { name: 'Update values' }));
  expect(await screen.findByRole('button', { name: 'Reading now' })).toBeDisabled();
  expect(screen.queryByText('Everything is up to date.')).toBeNull();

  read('2026-01-07', 12_345);
  await change({ reading: false, lastReadAt: '2026-01-07T10:00:00.000Z' });
  expect(await screen.findByText('Everything is up to date.')).toBeVisible();
  expect((await screen.findAllByText(/123\.45/)).length).toBeGreaterThan(0);
  expect(screen.getByRole('button', { name: 'Update values' })).toBeEnabled();
});

it('also opens the form when some accounts are kept by hand', async () => {
  const { state, user } = start({ pension: true });
  await user.click(await screen.findByRole('button', { name: 'Update values' }));
  expect(await screen.findByLabelText(/Old pension/)).toBeVisible();
  expect(screen.queryByLabelText(/Coins/)).toBeNull();
  expect(await screen.findByText(/connected accounts are being read now/)).toBeVisible();
  expect(state.connections[0]?.reading).toBe(true);
});

it('says which connection was not read, and why', async () => {
  const { change, user } = start({ pension: false });
  await user.click(await screen.findByRole('button', { name: 'Update values' }));
  await change({ reading: false, problem: 'unreachable' });
  expect(await screen.findByText(/did not answer/)).toBeVisible();
  expect(screen.getByRole('link', { name: 'Kraken' })).toBeVisible();
  expect(screen.queryByText('Everything is up to date.')).toBeNull();
});

it('says so when the reads cannot start', async () => {
  const { state, user } = start({ pension: true });
  const button = await screen.findByRole('button', { name: 'Update values' });
  state.offline = true;
  await user.click(button);
  expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);
  expect(screen.queryByLabelText(/Old pension/)).toBeNull();
});

it('only opens the form while the server cannot read connections', async () => {
  const { state, user } = start({ pension: true });
  state.connectionsReady = false;
  await user.click(await screen.findByRole('button', { name: 'Update values' }));
  expect(await screen.findByLabelText(/Old pension/)).toBeVisible();
  expect(state.connections[0]?.reading).toBe(false);
});

it('refreshes one account: a connected one is read, the other opens its form', async () => {
  const { state, user } = start({ pension: true });
  await user.click(await screen.findByRole('link', { name: 'Accounts' }));
  await user.click(await screen.findByRole('link', { name: /Coins/ }));
  await user.click(await screen.findByRole('button', { name: 'Update value' }));
  expect(await screen.findByRole('button', { name: 'Reading now' })).toBeDisabled();
  expect(state.connections[0]?.reading).toBe(true);
  await user.click(screen.getByRole('button', { name: /Type in a value/ }));
  expect(await screen.findByRole('dialog', { name: 'Update value' })).toBeVisible();
  await user.keyboard('{Escape}');

  await user.click(screen.getByRole('link', { name: 'Back' }));
  await user.click(await screen.findByRole('link', { name: /Old pension/ }));
  await user.click(await screen.findByRole('button', { name: 'Update value' }));
  expect(await screen.findByRole('dialog', { name: 'Update value' })).toBeVisible();
});
