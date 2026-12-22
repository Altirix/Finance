import { addDays, addMonths, type BankPayment, type Bill } from '@finance/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { today } from '../src/components/dates';
import { installFakeApi } from './fake-api';

function open(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
  return userEvent.setup();
}
const card = (name: RegExp | string) => screen.findByRole('region', { name });
const press = (user: ReturnType<typeof open>, name: RegExp | string) =>
  screen.findByRole('button', { name }).then((button) => user.click(button));
async function choose(user: ReturnType<typeof open>, label: string, option: string) {
  await user.click(screen.getByLabelText(label, { selector: 'button' }));
  await user.click(screen.getByRole('option', { name: option }));
}

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

const THIS_MONTH = `${today().slice(0, 7)}-01`;

/** A current account, and what makes a payment from it. */
function withAccount(amount = 50_000) {
  const api = installFakeApi();
  const account = (name: string, type: 'current' | 'savings') =>
    api.add({
      name,
      institution: 'other',
      type,
      currency: 'GBP',
      value: { date: today(), amount },
    });
  const accountId = account('Everyday', 'current');
  const paid = (date: string, payment: Partial<BankPayment>): BankPayment => ({
    id: crypto.randomUUID(),
    accountId,
    date,
    amount: -1_000,
    payee: 'Sample Shop',
    detail: null,
    chosen: null,
    bankCategory: null,
    ...payment,
  });
  return { ...api, account, accountId, paid };
}

it('says how to start without payments, and without accounts', async () => {
  installFakeApi();
  const user = open('/more');
  await user.click(await screen.findByRole('link', { name: /Spending/ }));
  expect(await screen.findByText('No payments yet')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Add connection' })).toHaveAttribute(
    'href',
    '/more/connections/new',
  );
});

it('sorts one payment by hand, then every payment like it', async () => {
  const { state, paid } = withAccount();
  state.bankPayments = [
    paid(THIS_MONTH, { detail: 'CARD 1' }),
    paid(THIS_MONTH, { amount: -400 }),
    paid(THIS_MONTH, { amount: 90_000, payee: 'Sample Employer' }),
    paid(`${addMonths(THIS_MONTH.slice(0, 7), -1)}-01`, {
      amount: -2_000,
      bankCategory: 'groceries',
    }),
  ];
  const user = open('/more/spending');
  expect(await screen.findByText(/6\.00 less than by this day in/)).toBeVisible();
  expect(await card('By category')).toHaveTextContent(/Not sorted2 payments£.14\.00/);
  expect(screen.getByText(/£.900\.00 came in/)).toBeVisible();

  // From the category to its payments, and on to one of them.
  await press(user, /^Not sorted/);
  const list = within(await screen.findByRole('dialog', { name: 'Not sorted' }));
  expect(list.queryByText('Sample Employer')).toBeNull();
  await user.click(list.getByRole('button', { name: /10\.00/ }));
  expect(await card('Payment')).toHaveTextContent('CARD 1');
  await press(user, 'Save');
  expect(screen.getByLabelText('Category', { selector: 'button' })).toHaveFocus();
  await choose(user, 'Category', 'Leisure');
  await press(user, 'Save');
  expect(await screen.findByText('Category saved.')).toBeVisible();
  expect(state.bankPayments[0]?.chosen).toBe('leisure');

  await press(user, /^All payments/);
  await press(user, /Sample Shop.*Leisure/);
  expect(screen.getByText('You picked its category.')).toBeVisible();
  await choose(user, 'Category', 'Shopping');
  await choose(user, 'Use it for', 'Every payment like it');
  await user.clear(screen.getByLabelText(/With this text/));
  await press(user, 'Save');
  expect(screen.getByText(/Enter at least two letters of the name/)).toBeVisible();
  await user.type(screen.getByLabelText(/With this text/), 'sample shop');
  await press(user, 'Save');
  expect(await screen.findByText('Rule saved.')).toBeVisible();
  expect(state.rules).toMatchObject([{ text: 'sample shop', category: 'shopping' }]);
  expect(state.bankPayments[0]?.chosen).toBeNull();
  expect(await card('By category')).toHaveTextContent(/Shopping2 payments£.14\.00/);

  await user.click(screen.getByLabelText('Month', { selector: 'button' }));
  await user.click(screen.getAllByRole('option')[1] as HTMLElement);
  expect(await screen.findByRole('button', { name: /Shopping ?1 payment/ })).toBeVisible();
});

it('takes a picked category off again', async () => {
  const { state, paid } = withAccount();
  state.bankPayments = [paid(THIS_MONTH, { chosen: 'health' })];
  const user = open('/more/spending');
  await press(user, /^All payments/);
  await press(user, /Sample Shop.*Health/);
  await press(user, 'Remove your category');
  expect(await screen.findByText('Your category was removed.')).toBeVisible();
  expect(state.bankPayments[0]?.chosen).toBeNull();
});

it('adds, changes and removes a rule', async () => {
  const { state } = withAccount();
  const user = open('/more/spending/rules');
  expect(await screen.findByText(/No rules yet/)).toBeVisible();
  await press(user, 'Add rule');
  await press(user, 'Save');
  expect(screen.getByLabelText(/With this text/)).toHaveFocus();
  await user.type(screen.getByLabelText(/With this text/), 'cafe');
  await choose(user, 'Category', 'Eating out');
  await press(user, 'Save');
  await press(user, /cafe/);
  await user.type(screen.getByLabelText(/With this text/), ' one');
  await press(user, 'Save');
  await press(user, /cafe one/);
  expect(state.rules).toMatchObject([{ text: 'cafe one', category: 'eating_out' }]);
  await press(user, 'Remove this rule');
  expect(await screen.findByText('Rule removed.')).toBeVisible();
  expect(state.rules).toEqual([]);
});

it('adds the first bill, and warns when the money runs out', async () => {
  const { state, account, accountId } = withAccount(5_000);
  account('Reserve', 'savings');
  const user = open('/more');
  await user.click(await screen.findByRole('link', { name: /Bills/ }));
  await press(user, 'Add bill');
  await press(user, 'Save');
  expect(screen.getByLabelText('Name')).toHaveFocus();
  expect(screen.getByText('Enter a date')).toBeVisible();
  await user.type(screen.getByLabelText('Name'), 'Rent');
  await user.type(screen.getByLabelText('Amount'), '80');
  await user.type(screen.getByLabelText('Next on'), addDays(today(), 3));
  await press(user, 'Save');
  expect(await screen.findByText('Bill saved.')).toBeVisible();
  expect(state.bills).toMatchObject([
    { accountId, amount: -8_000, every: 'month', startsOn: addDays(today(), 3), text: 'Rent' },
  ]);
  expect(await card('Everyday')).toHaveTextContent(/Rent.*30\.00 left/);
  expect(
    screen.getByText(/Everyday is expected to go below zero on .*, after Rent\./),
  ).toBeVisible();

  await press(user, /^Rent/);
  await choose(user, 'Money', 'Comes in');
  await choose(user, 'Account', 'Reserve');
  await choose(user, 'Due', 'Every week');
  await user.type(screen.getByLabelText(/^Text/), 'Lodger');
  await press(user, 'Save');
  expect(await screen.findByText(/comes in/)).toBeVisible();
  expect(state.bills).toMatchObject([{ amount: 8_000, every: 'week', text: 'Lodger' }]);

  await press(user, /^Rent/);
  await press(user, 'Remove this bill');
  expect(await screen.findByText('No bills yet')).toBeVisible();
});

it('offers what it finds in the payments, and keeps the 31st', async () => {
  const { state, accountId, paid } = withAccount();
  state.bankPayments = [1, 29, 57, 85].map((ago) =>
    paid(addDays(today(), -ago), { payee: 'Sample Gym' }),
  );
  const old: Bill = {
    id: crypto.randomUUID(),
    accountId,
    name: 'Phone',
    amount: -900,
    every: 'month',
    startsOn: '2025-01-31',
    text: 'Phone',
  };
  state.bills = [old];
  const user = open('/more/bills');
  await press(user, /^Found in your payments/);
  await press(user, /Sample Gym/);
  expect(screen.getByLabelText('Next on')).toHaveValue(addDays(today(), 27));
  await press(user, 'Save');
  expect(await screen.findByRole('button', { name: /Sample Gym.*last £.10\.00/ })).toBeVisible();
  expect(screen.queryByText('Found in your payments')).toBeNull();

  await press(user, /^Phone/);
  await user.clear(screen.getByLabelText('Amount'));
  await user.type(screen.getByLabelText('Amount'), '10');
  await press(user, 'Save');
  expect(await screen.findByText('Bill saved.')).toBeVisible();
  expect(state.bills.find((b) => b.id === old.id)).toEqual({ ...old, amount: -1_000 });
});
