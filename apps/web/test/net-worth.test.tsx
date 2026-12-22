import { londonDay, monthsBefore, type AccountType } from '@finance/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { installFakeApi } from './fake-api';

const TODAY = londonDay(new Date());
const ago = (months: number) => monthsBefore(TODAY, months);

function open(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
  return userEvent.setup();
}

/** An ISA, a home and a mortgage of made-up amounts, each with an older and a newer value. */
function withHome() {
  const api = installFakeApi();
  const add = (name: string, type: AccountType, before: number, now: number) => {
    const id = api.add({
      name,
      institution: 'other',
      type,
      currency: 'GBP',
      value: { date: ago(6), amount: before },
    });
    api.state.accounts.get(id)?.values.push({ date: ago(1), amount: now, source: 'manual' });
    return id;
  };
  const isa = add('Sample ISA', 'isa_stocks', 90_000, 100_000);
  const home = add('Sample home', 'home', 29_000_000, 30_000_000);
  const mortgage = add('Sample mortgage', 'mortgage', -21_000_000, -20_000_000);
  const latest = (id: string) => api.state.accounts.get(id)?.values.at(-1);
  return { ...api, isa, home, mortgage, latest };
}

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

it('makes the total a net worth, and shows it over time', async () => {
  withHome();
  const user = open('/overview');
  expect(await screen.findByText('Net worth', { selector: 'p' })).toBeVisible();
  expect(screen.getByText(/^£.301,000\.00 owned, £.200,000\.00 owed$/)).toBeVisible();
  expect(screen.getByRole('list', { name: 'Share of what you own' })).toHaveTextContent(
    /Property.*%/,
  );
  await user.click(await screen.findByRole('link', { name: /How it grew/ }));
  await user.click(await screen.findByRole('radio', { name: 'Net worth' }));
  const chart = within(screen.getByRole('figure', { name: 'Net worth over time' }));
  expect(chart.getByRole('slider')).toHaveAttribute(
    'aria-valuetext',
    expect.stringMatching(/value £.101,000\.00, you own £.301,000\.00, debts −£.200,000\.00$/),
  );
  await user.click(screen.getByRole('button', { name: 'About these figures' }));
  expect(screen.getByText(/leaves out bank and savings accounts, what else you own/)).toBeVisible();
});

it('says total value while there is no home or debt', async () => {
  installFakeApi().add({
    name: 'Sample ISA',
    institution: 'other',
    type: 'isa_stocks',
    currency: 'GBP',
    value: { date: TODAY, amount: 1_000 },
  });
  open('/overview');
  expect(await screen.findByText('Total value')).toBeVisible();
  expect(screen.queryByText(/owed/)).toBeNull();
});

it('adds a debt as what is owed, with no provider', async () => {
  const { state } = installFakeApi();
  const user = open('/accounts/new');
  await user.click(await screen.findByLabelText('Type', { selector: 'button' }));
  await user.click(screen.getByRole('option', { name: 'Mortgage' }));
  expect(screen.queryByLabelText('Provider')).toBeNull();
  await user.type(screen.getByLabelText('You owe'), '150000');
  await user.type(screen.getByLabelText('Name'), 'Sample mortgage');
  await user.click(screen.getByRole('button', { name: 'Add account' }));
  expect(await screen.findByText('Account added.')).toBeVisible();
  const [stored] = state.accounts.values();
  expect(stored).toMatchObject({
    account: { type: 'mortgage', institution: 'other' },
    values: [{ amount: -15_000_000 }],
  });
});

it('shows and changes a debt as an amount owed, without payments or transfers', async () => {
  const { mortgage, latest } = withHome();
  const user = open(`/accounts/${mortgage}`);
  expect(await screen.findByText(/^You owe · /)).toBeVisible();
  expect(screen.getByRole('figure', { name: 'You owe over time' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Add payment' })).toBeNull();
  expect(screen.queryByRole('link', { name: /Record a transfer/ })).toBeNull();
  expect(screen.queryByRole('link', { name: /Money in and out/ })).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Update value' }));
  await user.type(screen.getByLabelText('You owe'), '199000');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Value saved.')).toBeVisible();
  expect(latest(mortgage)).toMatchObject({ date: TODAY, amount: -19_900_000 });

  const values = within(screen.getByRole('region', { name: 'Values' }));
  await user.click(values.getByRole('button', { name: /£.200,000\.00/ }));
  expect(screen.getByLabelText('You owe')).toHaveValue('200000.00');
});

it('types in a home and a mortgage with the other values', async () => {
  const { home, mortgage, latest } = withHome();
  const user = open('/overview/values/new');
  await user.type(await screen.findByLabelText('Sample home'), '310000');
  const owed = screen.getByLabelText('Sample mortgage');
  expect(owed).toHaveAttribute('placeholder', expect.stringMatching(/^£.200,000\.00$/));
  await user.type(owed, '198000');
  await user.click(screen.getByRole('button', { name: 'Save values' }));
  expect(await screen.findByText('Values saved.')).toBeVisible();
  expect(latest(home)?.amount).toBe(31_000_000);
  expect(latest(mortgage)?.amount).toBe(-19_800_000);
});

it('keeps a debt a debt when it is edited', async () => {
  const { mortgage } = withHome();
  const user = open(`/accounts/${mortgage}/edit`);
  await user.click(await screen.findByLabelText('Type', { selector: 'button' }));
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
    'Mortgage✓',
    'Loan',
    'Student loan',
    'Credit card',
    'Other debt',
  ]);
});

it('says how to keep the history of a sold home', async () => {
  const { home } = withHome();
  const user = open(`/accounts/${home}/edit`);
  await user.click(await screen.findByRole('button', { name: 'Delete account' }));
  expect(screen.getByText(/add a value of 0 instead/)).toBeVisible();
});
