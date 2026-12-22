import { monthsBefore, type ForecastInput, type NewAccount } from '@finance/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { today } from '../src/components/dates';
import { formatRough } from '../src/components/money';
import { installFakeApi } from './fake-api';

function open(path = '/more/forecast') {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
  return userEvent.setup();
}
const card = (name: RegExp | string) => screen.findByRole('region', { name });
const born = (age: number) => monthsBefore(today(), age * 12);

const account = (name: string, type: NewAccount['type'], amount: number): NewAccount => ({
  name,
  institution: 'other',
  type,
  currency: 'GBP',
  value: { date: today(), amount },
});
/** Nothing grows, so the figures can be worked out by hand. */
const PLAN: ForecastInput = {
  bornOn: born(50),
  stopAge: 55,
  untilAge: 65,
  spending: 12_000_00,
  pensionMonthly: 0,
  otherMonthly: 1_000_00,
  statePension: 0,
  statePensionAge: 67,
  pensionAge: 57,
  growth: '0',
  swing: '0',
  countSavings: true,
  countCrypto: false,
  scottishTax: false,
};

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

it('goes from More to a first plan', async () => {
  const { state, add } = installFakeApi();
  add(account('Sample ISA', 'isa_stocks', 60_000_00));
  const user = open('/more');
  await user.click(await screen.findByRole('link', { name: /Forecast/ }));
  await user.click(await screen.findByRole('button', { name: 'Make a plan' }));
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByLabelText('Born on')).toHaveFocus();

  fireEvent.change(screen.getByLabelText('Born on'), { target: { value: born(50) } });
  await user.type(screen.getByLabelText('Stop work at age'), '99');
  await user.type(screen.getByLabelText('Spending a year'), '12000');
  expect(screen.queryByLabelText('Swing in a year')).toBeNull();
  await user.click(screen.getByRole('button', { name: /Assumptions/ }));
  await user.clear(screen.getByLabelText('Swing in a year'));
  await user.type(screen.getByLabelText('Swing in a year'), '80');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByText(/This has to be after you stop work/)).toBeVisible();
  expect(screen.getByText(/Enter 60% or less/)).toBeVisible();
  await user.clear(screen.getByLabelText('Stop work at age'));
  await user.type(screen.getByLabelText('Stop work at age'), '55');
  await user.clear(screen.getByLabelText('Swing in a year'));
  await user.type(screen.getByLabelText('Swing in a year'), '15');
  await user.click(screen.getByLabelText('Crypto'));
  await user.click(screen.getByRole('option', { name: 'Counted' }));
  await user.click(screen.getByRole('button', { name: 'Save' }));

  expect(await screen.findByText('Plan saved.')).toBeVisible();
  expect(screen.getByText('Chance your money lasts to 95')).toBeVisible();
  expect(state.forecast).toMatchObject({
    stopAge: 55,
    untilAge: 95,
    spending: 12_000_00,
    pensionMonthly: 0,
    statePension: 1_254_760,
    statePensionAge: born(50) < '1977-04-06' ? 67 : 68,
    growth: '4.00',
    countCrypto: true,
  });
});

it('shows the chance, the balances and what would last', async () => {
  const { state, add } = installFakeApi();
  state.forecast = PLAN;
  add(account('Sample ISA', 'isa_stocks', 30_000_00));
  add(account('Sample savings', 'savings', 6_000_00));
  add(account('Sample coins', 'crypto', 5_000_00));
  const user = open();
  // 96,000 at 55 lasts 8 of the 10 years.
  expect(await screen.findByText('Under 1%')).toBeVisible();
  expect(screen.getByText('It lasts in 0 of 1,000 made-up futures')).toBeVisible();
  const safer = await card('To last in 9 of 10 futures');
  expect(safer).toHaveTextContent(/Spend up to.*£.9,600.*Or stop work at.*Age 56.*Age 63/);
  expect(await card('When you stop work, at 55')).toHaveTextContent(/Usual.*£.96,000/);
  const pots = await card('Usual balances at 55');
  expect(pots).toHaveTextContent(/ISAs and investments£.30,000 now£.90,000/);
  expect(pots).toHaveTextContent(/Cash£.6,000 now£.6,000/);
  expect(within(pots).queryByText('Pensions')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'About these figures' }));
  expect(screen.getByText(/Left out: Sample coins\./)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Close' }));

  const chart = screen.getByRole('slider');
  fireEvent.keyDown(chart, { key: 'Home' });
  expect(chart.getAttribute('aria-valuetext')).toMatch(
    /^Age 50, \d{4}, good £.36,000, usual £.36,000, poor £.36,000$/,
  );
  expect(screen.getByRole('columnheader', { name: 'Age and year', hidden: true })).toBeDefined();
});

it('warns about money that is still locked', async () => {
  const { state, add } = installFakeApi();
  state.forecast = { ...PLAN, otherMonthly: 0 };
  add(account('Sample pension', 'pension_workplace', 900_000_00));
  open();
  // 12,000 a year fits in the Personal Allowance with the quarter that is free of tax.
  const plan = await card('Your plan');
  expect(plan).toHaveTextContent(/Tax when pensions pay.*£.0/);
  expect(plan).not.toHaveTextContent('Tax with the State Pension');
  expect(
    await screen.findByText(/You run short in over 99% of the futures while your pension/),
  ).toBeVisible();
});

it('shows the tax on pensions, by where the person lives', async () => {
  const { state, add } = installFakeApi();
  state.forecast = {
    ...PLAN,
    spending: 60_000_00,
    untilAge: 80,
    statePension: 12_000_00,
  };
  add(account('Sample pension', 'pension_workplace', 900_000_00));
  const user = open();
  const plan = await card('Your plan');
  expect(plan).toHaveTextContent(/Tax when pensions pay.*Tax with the State Pension.*from age 67/);
  const before = plan.textContent;
  await user.click(within(plan).getByRole('button', { name: /Spending a year/ }));
  await user.click(screen.getByRole('button', { name: /Assumptions/ }));
  await user.click(screen.getByLabelText('Income Tax'));
  await user.click(screen.getByRole('option', { name: 'Scotland' }));
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Plan saved.')).toBeVisible();
  expect(state.forecast.scottishTax).toBe(true);
  expect((await card('Your plan')).textContent).not.toBe(before);
});

it('fits someone who has stopped, and a plan that has ended', async () => {
  const { state, add } = installFakeApi();
  add(account('Sample ISA', 'isa_stocks', 900_000_00));
  state.forecast = { ...PLAN, bornOn: born(60) };
  open();
  expect(await screen.findByText('Over 99%')).toBeVisible();
  expect(screen.getByText(/You have stopped work/)).toBeVisible();
  expect(screen.queryByText('Or stop work at')).toBeNull();
  expect(screen.queryByRole('region', { name: /When you stop/ })).toBeNull();
  state.forecast = { ...PLAN, bornOn: born(65) };
  await queryClient.invalidateQueries();
  expect(await screen.findByText(/reached the last age/)).toBeVisible();
});

it('writes estimates to three figures', () => {
  expect(formatRough(123_456_789, 'GBP')).toBe('£\u202f1,230,000');
  expect(formatRough(-1_234, 'GBP')).toBe('\u2212£\u202f12');
  expect(formatRough(0, 'GBP')).toBe('£\u202f0');
});
