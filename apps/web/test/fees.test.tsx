import { monthsBefore, type Holding, type NewAccount } from '@finance/core';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { today } from '../src/components/dates';
import { installFakeApi } from './fake-api';

function open(path = '/more/fees') {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
  return userEvent.setup();
}
const card = (name: string) => screen.findByRole('region', { name });

const account = (name: string, change: Partial<NewAccount> = {}): NewAccount => ({
  name,
  institution: 'ajbell',
  type: 'isa_stocks',
  currency: 'GBP',
  value: { date: today(), amount: 10_000_00 },
  ...change,
});
const FUND: Holding = {
  instrumentId: '00000000-0000-4000-8000-000000000001',
  name: 'Sample fund',
  symbol: null,
  kind: 'fund',
  quantity: '10',
  cost: null,
  value: 10_000_00,
};

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

it('goes from More to the cost, and takes the fees that are missing', async () => {
  const { state, add } = installFakeApi();
  const isa = add(account('Sample ISA'), [FUND]);
  const pension = add(
    account('Sample pension', { institution: 'other', type: 'pension_workplace' }),
  );
  add(account('Dollars', { currency: 'USD' }));
  state.feesPaid.set(isa, { charged: 24_00, dealing: 5_00 });
  const user = open('/more');
  await user.click(await screen.findByRole('link', { name: /Fees/ }));

  expect(await screen.findByText('Cost a year, so far')).toBeVisible();
  expect(screen.getByText(/0\.13% of £.20,000\.00/)).toBeVisible();
  expect(screen.getByText(/Not counted yet: Sample pension and Sample fund/)).toBeVisible();
  expect(screen.getByText(/1 account in another currency not counted/)).toBeVisible();
  expect(await card('Taken in the last 12 months')).toHaveTextContent(/£.24\.00.*£.5\.00/);

  await user.click(screen.getByRole('button', { name: /Sample pension/ }));
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByLabelText('Rate')).toHaveFocus();
  await user.type(screen.getByLabelText('Rate'), '0.4');
  await user.type(screen.getByLabelText('At most'), '30');
  await user.type(screen.getByLabelText('Fixed fee'), '5');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Fee saved.')).toBeVisible();
  expect(state.accountFees.get(pension)).toEqual({ rate: '0.400', most: 30_00, fixed: 5_00 });

  await user.click(screen.getByRole('button', { name: /Sample fund/ }));
  await user.type(screen.getByLabelText('Ongoing charge'), '0.055');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Cost a year')).toBeVisible();
  // 25 of the platform, 35 of the pension and 5.50 of the fund.
  expect(await card('Funds · £\u202f5.50')).toHaveTextContent(/0\.055% of £.10,000\.00/);
  expect(await card('Platforms and pensions · £\u202f60.00')).toHaveTextContent(
    /Sample pension0\.35% a year, as you typed it.*Sample ISA0\.25% a year, the published fee/,
  );
});

it('takes a typed fee and charge back', async () => {
  const { state, add } = installFakeApi();
  const isa = add(account('Sample ISA'), [FUND]);
  const other = add(account('Other one', { institution: 'other' }));
  state.accountFees.set(isa, { rate: '0', most: 10_00, fixed: 0 });
  state.accountFees.set(other, { rate: '1', most: null, fixed: 0 });
  state.fundCharges.set(FUND.instrumentId, '0.1');
  const user = open();
  await user.click(await screen.findByRole('button', { name: /No yearly fee/ }));
  await user.click(screen.getByRole('button', { name: /Sample ISA.*Change/ }));
  expect(screen.getByLabelText('At most')).toHaveValue('10.00');
  await user.click(screen.getByRole('button', { name: 'Use the published fee' }));
  expect(await screen.findByRole('button', { name: /Sample ISA0\.25%/ })).toBeVisible();
  await user.click(screen.getByRole('button', { name: /Other one/ }));
  await user.click(screen.getByRole('button', { name: 'Remove this fee' }));
  expect(await screen.findByRole('button', { name: /Other oneFee not known.*Add/ })).toBeVisible();
  await user.click(screen.getByRole('button', { name: /Sample fund/ }));
  await user.click(screen.getByRole('button', { name: 'Remove this charge' }));
  expect(await screen.findByText(/Charge not known/)).toBeVisible();
  expect(state.fundCharges.get(FUND.instrumentId)).toBeNull();
});

it('asks for an account first', async () => {
  installFakeApi();
  open();
  expect(await screen.findByText('No accounts yet')).toBeVisible();
});

it('shows in the forecast what fees take', async () => {
  const { state, add } = installFakeApi();
  const isa = add(account('Sample ISA'));
  const plan = {
    bornOn: monthsBefore(today(), 50 * 12),
    stopAge: 51,
    untilAge: 60,
    spending: 1_00,
    pensionMonthly: 0,
    otherMonthly: 0,
    statePension: 0,
    statePensionAge: 67,
    pensionAge: 57,
    growth: '0',
    swing: '0',
    countSavings: true,
    countCrypto: false,
    scottishTax: false,
  };
  state.forecast = plan;
  state.accountFees.set(isa, { rate: '10', most: null, fixed: 0 });
  open('/more/forecast');
  const row = await screen.findByRole('link', { name: /Fees/ });
  expect(row).toHaveTextContent(/10\.00% a year.*usual balance at 51.*−£.1,000/);
  expect(await card('Usual balances at 51')).toHaveTextContent(/£.9,000/);

  state.accountFees.clear();
  state.accounts.get(isa)!.account.institution = 'trading212';
  await queryClient.invalidateQueries();
  expect(await screen.findByText(/comes off the growth/)).toBeVisible();
});
