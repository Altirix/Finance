import { addDays, monthsBefore, type GoalInput, type NewAccount } from '@finance/core';
import { render, screen } from '@testing-library/react';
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
const account = (change: Partial<NewAccount> = {}): NewAccount => ({
  name: 'Sample LISA',
  institution: 'other',
  type: 'isa_lifetime',
  currency: 'GBP',
  value: { date: monthsBefore(today(), 24), amount: 5_000_00 },
  ...change,
});
const inYears = (years: number) => monthsBefore(today(), -12 * years);
const goal = (change: Partial<GoalInput> = {}): GoalInput => ({
  name: 'House deposit',
  target: 15_800_00,
  date: inYears(3),
  growth: '0',
  ...change,
});
const card = () => screen.findByRole('region', { name: /^Goal/ });

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

it('sets a goal on an account, changes it and removes it', async () => {
  const { state, add } = installFakeApi();
  const id = add(account());
  const user = open(`/accounts/${id}`);
  await user.click(await screen.findByRole('button', { name: /Set a goal/ }));
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByLabelText('For')).toHaveFocus();
  await user.type(screen.getByLabelText('For'), 'House deposit');
  await user.type(screen.getByLabelText('Target'), '0');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByLabelText('Target')).toHaveFocus();
  expect(screen.getByText('Target: Enter more than zero')).toBeVisible();
  await user.clear(screen.getByLabelText('Target'));
  await user.type(screen.getByLabelText('Target'), '15800');
  await user.type(screen.getByLabelText('By'), today());
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByText('By: Pick a day after today')).toBeVisible();
  await user.clear(screen.getByLabelText('By'));
  await user.type(screen.getByLabelText('By'), inYears(3));
  await user.type(screen.getByRole('textbox', { name: 'Growth' }), '21');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByText('Growth: Enter 20% or less')).toBeVisible();
  await user.clear(screen.getByRole('textbox', { name: 'Growth' }));
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Goal saved.')).toBeVisible();
  expect(state.goals.get(id)).toEqual(goal({ growth: '0.00' }));
  expect(await card()).toHaveTextContent(/So far31% of £.15,800\.00£.5,000\.00/);
  expect(await card()).toHaveTextContent(/Behind.*Needed a month£.240\.00 from you.*£.300\.00/);

  await user.click(screen.getByRole('button', { name: /Change the goal/ }));
  expect(screen.getByLabelText('Target')).toHaveValue('15800.00');
  await user.click(screen.getByRole('button', { name: 'Remove this goal' }));
  expect(await screen.findByText('Goal removed.')).toBeVisible();
  expect(screen.queryByRole('region', { name: /^Goal/ })).toBeNull();
});

it('lists every goal on the overview with how it goes, and opens its account', async () => {
  const { state, add, pay } = installFakeApi();
  const behind = add(account());
  const other = { type: 'isa_stocks' } as const;
  const onTrack = add(account({ ...other, name: 'On track' }));
  pay(onTrack, { date: monthsBefore(today(), 6), amount: 6_000_00 });
  const reached = add(account({ ...other, name: 'Reached' }));
  const missed = add(account({ ...other, name: 'Missed' }));
  const fresh = add(account({ ...other, value: { date: today(), amount: 5_000_00 } }));
  state.goals.set(behind, goal());
  state.goals.set(onTrack, goal({ name: 'Car' }));
  state.goals.set(reached, goal({ name: 'Trip', target: 4_000_00 }));
  state.goals.set(missed, goal({ name: 'Boat', date: addDays(today(), -1) }));
  state.goals.set(fresh, goal({ name: 'Bike' }));
  const user = open('/overview');
  expect(await screen.findByRole('link', { name: /^House deposit/ })).toHaveTextContent(
    /Behind, £.300\.00 a month needed for .*31%/,
  );
  expect(screen.getByRole('link', { name: /^Car/ })).toHaveTextContent(/On track for/);
  expect(screen.getByRole('link', { name: /^Trip/ })).toHaveTextContent(/Reached100%/);
  expect(screen.getByRole('link', { name: /^Boat/ })).toHaveTextContent(/Not reached by/);
  expect(screen.getByRole('link', { name: /^Bike/ })).toHaveTextContent(
    /Bike£.300\.00 a month needed/,
  );
  await user.click(screen.getByRole('link', { name: /^Car/ }));
  expect(await card()).toHaveTextContent(/On track.*Paid in a monthOn average lately£.50/);
});

it.each([
  ['a new account', { value: { date: today(), amount: 1 } }, {}, /Known after 3 months.*Not yet/],
  ['a day that has passed', {}, { date: addDays(today(), -1) }, /has passed. Pick a new day/],
  ['more than a year allows', {}, { target: 90_000_00 }, /more than a Lifetime ISA can take/],
  ['a goal that is reached', {}, { target: 1_00 }, /Reached100% of/],
] as const)('says so for %s', async (_, change, goalChange, words) => {
  const { state, add } = installFakeApi();
  const id = add(account(change));
  state.goals.set(id, goal(goalChange));
  open(`/accounts/${id}`);
  expect(await card()).toHaveTextContent(words);
});

it('has no goal for a debt', async () => {
  const { add } = installFakeApi();
  const id = add(account({ type: 'mortgage' }));
  open(`/accounts/${id}`);
  expect(await screen.findByRole('button', { name: 'Delete account' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /goal/ })).toBeNull();
});
