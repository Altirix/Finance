import type { Connection } from '@finance/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { installFakeApi } from './fake-api';

function open(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
  return userEvent.setup();
}

const CONNECTION: Connection = {
  id: '7b0f4f0e-8a53-4d0c-9a70-3f1f0c7f6a11',
  connector: 'kraken',
  name: 'My coins',
  accounts: [],
  lastReadAt: '2026-01-05T23:30:00.000Z',
  problem: 'key_refused',
  reading: false,
};
const PAGE = `/more/connections/${CONNECTION.id}`;

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

it('connects a provider, and says what is wrong with a key', async () => {
  const { state, add } = installFakeApi();
  const byHand = add({
    name: 'Old ISA',
    institution: 'trading212',
    type: 'isa_stocks',
    currency: 'GBP',
    value: { date: '2026-01-05', amount: 100 },
  });
  const user = open('/more');
  await user.click(await screen.findByRole('link', { name: /Connections/ }));
  await user.click(await screen.findByRole('link', { name: 'Add connection' }));

  await user.click(await screen.findByRole('button', { name: 'Connect' }));
  expect(state.connected).toBeNull();
  await user.type(screen.getByLabelText('API key'), ' made-up-key ');
  await user.type(screen.getByLabelText('Secret key'), 'made-up-secret');
  expect(screen.getByLabelText('Secret key')).toHaveAttribute('type', 'password');
  await user.click(screen.getByLabelText('Save to'));
  await user.click(screen.getByRole('option', { name: 'Old ISA' }));

  state.keyProblem = 'key_too_powerful';
  await user.click(screen.getByRole('button', { name: 'Connect' }));
  expect(await screen.findByText(/can trade or move money/)).toBeVisible();
  state.keyProblem = null;
  await user.click(screen.getByRole('button', { name: 'Connect' }));

  expect(await screen.findByRole('heading', { name: 'Trading 212' })).toBeVisible();
  expect(state.connected).toEqual({
    connector: 'trading212',
    name: 'Trading 212',
    type: 'isa_stocks',
    credentials: { key: 'made-up-key', secret: 'made-up-secret' },
    accountId: byHand,
  });
});

it('drops the typed keys when another provider is chosen', async () => {
  installFakeApi();
  const user = open('/more/connections/new');
  await user.type(await screen.findByLabelText('API key'), 'made-up-key');
  await user.click(screen.getByLabelText('Provider'));
  await user.click(screen.getByRole('option', { name: 'Kraken' }));
  expect(screen.getByLabelText('API key')).toHaveValue('');
  expect(screen.getByLabelText('Name')).toHaveValue('Kraken');
});

it('shows a problem, and clears it with a new key', async () => {
  const { state } = installFakeApi();
  state.connections = [CONNECTION];
  const user = open(PAGE);
  expect(await screen.findByText(/did not accept what you entered/)).toBeVisible();
  await user.click(screen.getByRole('link', { name: 'Replace the key' }));
  await user.type(await screen.findByLabelText('API key'), 'new');
  await user.type(screen.getByLabelText('Secret key'), 'new');
  await user.click(screen.getByRole('button', { name: 'Save the new key' }));
  expect(await screen.findByRole('button', { name: 'Update now' })).toBeEnabled();
  expect(screen.queryByText(/did not accept what you entered/)).toBeNull();
});

it('reads now, and disconnects after a second yes', async () => {
  const { state } = installFakeApi();
  state.connections = [CONNECTION];
  const user = open(PAGE);
  await user.click(await screen.findByRole('button', { name: 'Update now' }));
  expect(await screen.findByRole('button', { name: 'Reading' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Disconnect' }));
  const sheet = await screen.findByRole('alertdialog');
  await user.click(within(sheet).getByRole('button', { name: 'Disconnect' }));
  expect(await screen.findByText('My coins was disconnected.')).toBeVisible();
  expect(state.connections).toEqual([]);
});

it('says what the server needs before anything can be connected', async () => {
  const { state } = installFakeApi();
  state.connectionsReady = false;
  open('/more/connections');
  expect(await screen.findByText(/CREDENTIALS_KEY/)).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Add connection' })).toBeNull();
});

it('asks for no account type when one key reads several accounts', async () => {
  const { state } = installFakeApi();
  const user = open('/more/connections/new');
  expect(await screen.findByLabelText('Type')).toBeVisible();
  expect(screen.queryByText(/Nobody has tried/)).toBeNull();
  await user.click(screen.getByLabelText('Provider'));
  await user.click(screen.getByRole('option', { name: 'Two brokers' }));
  expect(screen.getByText(/Nobody has tried Two brokers/)).toBeVisible();
  expect(screen.queryByLabelText('Type')).toBeNull();
  expect(screen.getByText(/Check the type of each one/)).toBeVisible();
  await user.type(screen.getByLabelText('API key'), 'made-up-key');
  await user.type(screen.getByLabelText('Secret key'), 'made-up-secret');
  await user.click(screen.getByRole('button', { name: 'Connect' }));
  expect(await screen.findByRole('heading', { name: 'Two brokers' })).toBeVisible();
  expect(state.connected).toMatchObject({ connector: 'snaptrade', accountId: null });
});

it('looks for new accounts, and says how many it added', async () => {
  const { state } = installFakeApi();
  state.connections = [{ ...CONNECTION, connector: 'snaptrade', problem: 'sign_in_again' }];
  state.newAccounts = 2;
  const user = open(PAGE);
  expect(await screen.findByText(/Sign in to it again at/)).toBeVisible();
  const button = screen.getByRole('button', { name: /Add new accounts/ });
  await user.click(button);
  expect(await screen.findByText('2 accounts were added.')).toBeVisible();
  await user.click(screen.getByRole('button', { name: /Add new accounts/ }));
  expect(await screen.findByText('There are no new accounts.')).toBeVisible();
});

it('looks for no accounts when a key opens only one', async () => {
  const { state } = installFakeApi();
  state.connections = [CONNECTION];
  open(PAGE);
  expect(await screen.findByRole('button', { name: 'Disconnect' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /Add new accounts/ })).toBeNull();
});

it('speaks of addresses, not of a key, for a wallet', async () => {
  const { state } = installFakeApi();
  const user = open('/more/connections/new');
  await user.click(await screen.findByLabelText('Provider'));
  await user.click(screen.getByRole('option', { name: 'Bitcoin wallet' }));
  expect(screen.getByRole('heading', { name: 'What to enter' })).toBeVisible();
  expect(screen.queryByText(/view-only key/)).toBeNull();
  await user.type(screen.getByLabelText('Addresses'), 'made-up');
  await user.click(screen.getByRole('button', { name: 'Connect' }));
  await user.click(await screen.findByRole('link', { name: 'Change the addresses' }));
  await user.type(await screen.findByLabelText('Addresses'), 'made-up another');
  await user.click(screen.getByRole('button', { name: 'Save the new addresses' }));
  await user.click(await screen.findByRole('button', { name: 'Disconnect' }));
  expect(await screen.findByText(/Finance deletes the addresses/)).toBeVisible();
  expect(state.connected).toMatchObject({ credentials: { addresses: 'made-up' } });
});
