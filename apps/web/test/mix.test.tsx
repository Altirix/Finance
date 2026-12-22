import type { MixAnswer, MixTarget } from '@finance/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { installFakeApi } from './fake-api';

const NONE = { shares: 0, bonds: 0, cash: 0, crypto: 0 };

function open(amounts: MixAnswer['amounts'], target: MixTarget | null = null, unsorted = 0) {
  const { state } = installFakeApi();
  Object.assign(state, { mix: amounts, mixTarget: target, unsorted });
  render(<App router={createMemoryRouter(routes, { initialEntries: ['/holdings'] })} />);
  return { state, user: userEvent.setup() };
}
const rows = async () =>
  within(await screen.findByRole('region', { name: 'Mix' }))
    .getAllByRole('listitem')
    .map((row) => row.textContent);

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

it('takes a target, and says what to add to next', async () => {
  const { state, user } = open({ ...NONE, shares: 7_000_00, cash: 3_000_00 });
  expect(await rows()).toEqual([
    expect.stringMatching(/^Shares70%£.7,000\.00$/),
    expect.stringMatching(/^Cash30%£.3,000\.00$/),
    'TargetThe split you wantSet',
  ]);

  await user.click(screen.getByRole('button', { name: /Target/ }));
  await user.type(screen.getByLabelText('Shares'), '80');
  await user.type(screen.getByLabelText('Bonds'), '1.5');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Bonds: Enter a whole number from 0 to 100');
  expect(screen.getByLabelText('Bonds')).toHaveFocus();
  await user.clear(screen.getByLabelText('Bonds'));
  await user.type(screen.getByLabelText('Bonds'), '10');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('alert')).toHaveTextContent('These add up to 90%. Make it 100%.');
  expect(state.mixTarget).toBeNull();
  await user.type(screen.getByLabelText('Cash'), '10');
  await user.click(screen.getByRole('button', { name: 'Save' }));

  expect(await screen.findByText('Target saved.')).toBeVisible();
  expect(state.mixTarget).toEqual({ shares: 80, bonds: 10, cash: 10, crypto: 0 });
  expect(await rows()).toEqual([
    expect.stringMatching(/^Add to next£.1,000\.00 below your targetShares$/),
    expect.stringMatching(/^Shares70%, target 80%£.7,000\.00$/),
    expect.stringMatching(/^BondsNone yet, target 10%£.0\.00$/),
    expect.stringMatching(/^Cash30%, target 10%£.3,000\.00$/),
    'Target80% shares, 10% bonds and 10% cashChange',
  ]);
});

it('says so when everything is on target, and lets the target go', async () => {
  const { state, user } = open(
    { ...NONE, shares: 8_010_00, cash: 1_990_00 },
    { ...NONE, shares: 80, cash: 20 },
  );
  expect((await rows()).slice(0, 2)).toEqual([
    'On targetNo part is more than 1% of the total away',
    expect.stringMatching(/^Shares80%, target 80%£.8,010\.00$/),
  ]);
  await user.click(screen.getByRole('button', { name: /Target/ }));
  expect(screen.getByLabelText('Cash')).toHaveValue('20');
  await user.click(screen.getByRole('button', { name: 'Remove the target' }));
  expect(await screen.findByText('Target saved.')).toBeVisible();
  expect(state.mixTarget).toBeNull();
  expect((await rows())[0]).toMatch(/^Shares/);
});

it('leads to the overlap page for a pension that is not sorted', async () => {
  open(NONE, { ...NONE, shares: 100 }, 5_000_00);
  expect((await rows())[0]).toMatch(/^Shares/);
  expect(screen.queryByText('On target')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Not sorted yet.*5,000\.00/ })).toHaveAttribute(
    'href',
    '/holdings/overlap',
  );
});

it('stays away when nothing is owned', async () => {
  open(NONE);
  expect(await screen.findByText('No holdings yet')).toBeVisible();
  await vi.waitFor(() => expect(queryClient.isFetching()).toBe(0));
  expect(screen.queryByRole('region', { name: 'Mix' })).not.toBeInTheDocument();
});
