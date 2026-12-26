import type { Connection } from '@finance/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { goTo } from '../src/api/leave';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { installFakeApi } from './fake-api';

vi.mock('../src/api/leave', () => ({ goTo: vi.fn() }));
const BANK_PAGE = 'https://bank.example.org/sign-in';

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

beforeEach(() => {
  queryClient.clear();
  vi.mocked(goTo).mockClear();
});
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
  expect(screen.getByRole('link', { name: 'keys.example.org' })).toHaveAttribute(
    'href',
    'https://keys.example.org',
  );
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

it('leads from the ISA to a key for the Invest account', async () => {
  const { state, add } = installFakeApi();
  const isa = add({
    name: 'My ISA',
    institution: 'trading212',
    type: 'isa_stocks',
    currency: 'GBP',
    value: { date: '2026-01-05', amount: 100 },
  });
  const accounts = [{ id: isa, name: 'My ISA' }];
  state.connections = [{ ...CONNECTION, connector: 'trading212', accounts, problem: null }];
  const user = open(PAGE);
  await user.click(await screen.findByRole('link', { name: /Add another account/ }));
  expect(await screen.findByLabelText('Provider')).toHaveTextContent('Trading 212');
  expect(screen.getByLabelText('Type')).toHaveTextContent('General investment account');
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

it('asks which bank, then goes to its sign-in page', async () => {
  const { state } = installFakeApi();
  const user = open('/more/connections/new');
  await user.click(await screen.findByLabelText('Provider'));
  await user.click(screen.getByRole('option', { name: 'Sign-in bank' }));
  expect(screen.getByLabelText('Redirect URL')).toHaveValue(
    `${window.location.origin}/more/connections/signed-in`,
  );
  await user.type(screen.getByLabelText('API key'), 'made-up-key');
  await user.type(screen.getByLabelText('Secret key'), 'made-up-secret');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(await screen.findByLabelText('Bank'));
  await user.click(screen.getByRole('option', { name: 'Bank B' }));
  expect(goTo).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await vi.waitFor(() => expect(goTo).toHaveBeenCalledWith(BANK_PAGE));
  expect(state.signIns.map((s) => s.choice)).toEqual([null, 'Bank B']);
  expect(state.connected).toBeNull();
});

it('finishes after the bank, also when its app was slower', async () => {
  const { state } = installFakeApi();
  state.connections = [{ ...CONNECTION, connector: 'monzo', problem: null }];
  state.keyProblem = 'not_approved';
  const user = open('/more/connections/signed-in?state=st&code=made-up');
  await user.click(await screen.findByRole('button', { name: 'Finish' }));
  expect(await screen.findByText(/has not let Finance in yet/)).toBeVisible();
  state.keyProblem = null;
  await user.click(screen.getByRole('button', { name: 'Finish' }));
  expect(await screen.findByRole('heading', { name: 'My coins' })).toBeVisible();
  expect(state.returned).toEqual({ state: 'st', code: 'made-up' });
});

it('says so when the sign-in at the bank was stopped', async () => {
  installFakeApi();
  open('/more/connections/signed-in?state=st&error=access_denied');
  expect(await screen.findByText(/nothing was connected/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Finish' })).toBeNull();
});

it('signs in again where there is no key to replace', async () => {
  const { state } = installFakeApi();
  state.connections = [{ ...CONNECTION, connector: 'monzo', problem: 'consent_ended' }];
  const user = open(PAGE);
  expect(screen.queryByRole('link', { name: 'Replace the key' })).toBeNull();
  await user.click(await screen.findByRole('button', { name: 'Sign in again' }));
  await vi.waitFor(() => expect(goTo).toHaveBeenCalledWith(BANK_PAGE));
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
