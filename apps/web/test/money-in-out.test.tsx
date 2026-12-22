import { taxYearName, taxYearOf, taxYearStart, type NewAccount } from '@finance/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { today } from '../src/components/dates';
import { installFakeApi } from './fake-api';

const ISA: NewAccount = {
  name: 'My ISA',
  institution: 'trading212',
  type: 'isa_stocks',
  currency: 'GBP',
  value: { date: '2026-01-05', amount: 1_000_000 },
};
const PENSION: NewAccount = { ...ISA, name: 'Work pension', type: 'pension_workplace' };
const thisYear = taxYearOf(today());

function open(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
  return userEvent.setup();
}

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

it('shows each tax year of all accounts, then of one', async () => {
  const { add, pay } = installFakeApi();
  const isa = add(ISA);
  const pension = add(PENSION);
  add({ ...ISA, name: 'Coins', type: 'crypto' });
  pay(isa, { amount: 200_000, date: taxYearStart(thisYear - 1) });
  pay(isa, { amount: 100_000 });
  pay(isa, { kind: 'withdrawal', amount: -30_000 });
  pay(pension, { kind: 'employer_contribution', amount: 50_000 });

  const user = open('/accounts');
  await user.click(await screen.findByRole('link', { name: /Money in and out/ }));
  expect(await screen.findByText(/3,000\.00 paid in · £.300\.00 taken out/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'About these figures' }));
  expect(screen.getByText(/No payments are recorded for Coins/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Close' }));

  const year = screen.getByRole('button', { name: new RegExp(taxYearName(thisYear)) });
  expect(year).toHaveTextContent(/£.1,000\.00$/);
  expect(year).toHaveTextContent(/£.500\.00 added for you/);
  expect(year).toHaveTextContent(/£.300\.00 taken out/);
  await user.click(year);
  const sheet = within(screen.getByRole('dialog'));
  expect(sheet.getByRole('region', { name: 'Work pension' })).toHaveTextContent(
    /Employer£.500\.00/,
  );
  await user.click(sheet.getByRole('button', { name: 'Close' }));

  await user.click(screen.getByLabelText('Account'));
  await user.click(screen.getByRole('option', { name: 'Work pension' }));
  expect(await screen.findByText(/£.0\.00 paid in/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'About these figures' }));
  expect(screen.queryByText(/No payments are recorded/)).toBeNull();
});

it('opens on the account it was reached from, also without payments', async () => {
  const { add } = installFakeApi();
  const user = open(`/accounts/${add(ISA)}`);
  await user.click(await screen.findByRole('link', { name: /Money in and out/ }));
  expect(await screen.findByText('No payments yet')).toBeVisible();
  expect(screen.getByLabelText('Account')).toHaveTextContent('My ISA');
});

it('records money taken out of a pension', async () => {
  const { state, add } = installFakeApi();
  const id = add(PENSION);
  const user = open(`/accounts/${id}`);
  await user.click(await screen.findByRole('button', { name: 'Add payment' }));
  await user.click(screen.getByRole('button', { name: 'I took money out' }));
  await user.type(screen.getByLabelText('Amount'), '250');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await vi.waitFor(() =>
    expect(state.accounts.get(id)?.payments).toMatchObject([
      { kind: 'withdrawal', amount: -25_000 },
    ]),
  );
});
