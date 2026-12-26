import type { Connection } from '@finance/core';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { installFakeApi } from './fake-api';

/* A new account goes to the screen that imports it, and asks for no value. */

function open() {
  render(<App router={createMemoryRouter(routes, { initialEntries: ['/accounts/new'] })} />);
  return userEvent.setup();
}
type User = ReturnType<typeof open>;

async function pick(user: User, label: string, option: string) {
  await user.click(await screen.findByRole('combobox', { name: label }));
  await user.click(screen.getByRole('option', { name: option }));
}
const noValueAsked = () => expect(screen.queryByRole('textbox', { name: 'Value' })).toBeNull();

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

it('goes on to connect a provider, with it and the type picked', async () => {
  const { state } = installFakeApi();
  const user = open();
  await pick(user, 'Provider', 'Kraken');
  noValueAsked();
  await pick(user, 'Type', 'General investment account');
  await user.click(screen.getByRole('button', { name: 'Continue' }));

  expect(await screen.findByRole('heading', { name: 'New connection' })).toBeVisible();
  expect(await screen.findByRole('combobox', { name: 'Provider' })).toHaveTextContent('Kraken');
  expect(screen.getByRole('combobox', { name: 'Type' })).toHaveTextContent('General investment');
  expect(state.accounts.size).toBe(0);

  await user.click(screen.getByRole('link', { name: 'Back' }));
  expect(await screen.findByRole('heading', { name: 'New account' })).toBeVisible();
});

it('adds an account without a value, then asks for its files', async () => {
  const { state } = installFakeApi();
  const user = open();
  await pick(user, 'Provider', 'AJ Bell');
  noValueAsked();
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(state.accounts.size).toBe(0);
  await user.type(screen.getByLabelText('Name'), 'My SIPP');
  await user.click(screen.getByRole('button', { name: 'Continue' }));

  expect(await screen.findByLabelText('CSV files')).toBeInTheDocument();
  expect([...state.accounts.values()]).toMatchObject([
    { account: { name: 'My SIPP', institution: 'ajbell', currency: 'GBP' }, values: [] },
  ]);
  await user.click(screen.getByRole('link', { name: 'Back' }));
  expect(await screen.findByRole('heading', { name: 'My SIPP' })).toBeVisible();
});

it('connects a broker through the connector that reads it, once', async () => {
  const { state } = installFakeApi();
  const known: Connection = {
    id: '7b0f4f0e-8a53-4d0c-9a70-3f1f0c7f6a11',
    connector: 'snaptrade',
    name: 'My brokers',
    accounts: [],
    lastReadAt: null,
    problem: null,
    reading: false,
  };
  const user = open();
  await pick(user, 'Provider', 'Robinhood');
  // Its accounts bring their own types.
  expect(screen.queryByRole('combobox', { name: 'Type' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(await screen.findByRole('combobox', { name: 'Provider' })).toHaveTextContent(
    'Two brokers',
  );

  state.connections = [known];
  await queryClient.invalidateQueries();
  await user.click(screen.getByRole('link', { name: 'Back' }));
  await pick(user, 'Provider', 'Robinhood');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(await screen.findByRole('heading', { name: 'My brokers' })).toBeVisible();
});

it('asks for the value where nothing can be imported', async () => {
  installFakeApi();
  const user = open();
  await pick(user, 'Provider', 'Mercer (Aviva)');
  expect(screen.getByRole('textbox', { name: 'Value' })).toBeVisible();
  expect(screen.queryByRole('combobox', { name: 'Value' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Add account' })).toBeVisible();
});
