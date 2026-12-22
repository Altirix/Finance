import { addDays } from '@finance/core';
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

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

const SAVER = {
  name: 'Sample saver',
  rate: '8',
  monthlyMax: 20_000,
  monthlyMin: 0,
  withdrawals: true,
  termMonths: 12,
  opened: null,
};
const MONEY = {
  available: 240_000,
  monthly: 0,
  easyRate: '4',
  easyTaxFree: false,
  taxBand: null,
};

it('goes from nothing to a plan', async () => {
  const { state } = installFakeApi();
  const user = open('/more');
  await user.click(await screen.findByRole('link', { name: /Regular savers/ }));
  await user.click(await screen.findByRole('button', { name: 'Add your savings' }));
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByLabelText('Ready to pay in')).toHaveFocus();
  await user.type(screen.getByLabelText('Ready to pay in'), '2400');
  await user.type(screen.getByLabelText('Rate (AER)'), '400');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByText(/Enter a rate such as 6.25/)).toBeVisible();
  await user.clear(screen.getByLabelText('Rate (AER)'));
  await user.type(screen.getByLabelText('Rate (AER)'), '4');
  await user.click(screen.getByRole('button', { name: 'Save' }));

  await user.click(await screen.findByRole('button', { name: 'Add saver' }));
  await user.type(screen.getByLabelText('Name'), 'Sample saver');
  await user.type(screen.getByLabelText('Rate (AER)'), '8');
  await user.type(screen.getByLabelText('Most a month'), '200');
  await user.type(screen.getByLabelText('Least a month'), '300');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByText(/The least cannot be more than the most/)).toBeVisible();
  await user.clear(screen.getByLabelText('Least a month'));
  await user.click(screen.getByRole('button', { name: 'Save' }));

  expect(await screen.findByText(/148\.00 with this plan, .*96\.00 if it all stays/)).toBeVisible();
  expect(await card(/Pay in this month/)).toHaveTextContent(/Sample saver£.200\.00/);
  expect(await card('Savers')).toHaveTextContent(/\+£.104\.00/);
  await user.click(screen.getByRole('button', { name: /Towards your savings allowance.*148\.00/ }));
  expect(await card('Interest')).toHaveTextContent(/From easy access.*In all.*148\.00/);
  await user.click(screen.getByRole('button', { name: 'Close' }));
  await user.click(screen.getByRole('button', { name: /Month by month/ }));
  const months = within(await card('The next 12 months')).getAllByRole('listitem');
  expect(months).toHaveLength(12);
  expect(months[0]).toHaveTextContent(/Sample saver £.200\.00 · £.2,200\.00 left in easy access/);
  expect(state.savers.money).toMatchObject({ available: 240_000, monthly: 0, easyRate: '4.00' });
  expect(state.savers.savers).toMatchObject([{ monthlyMax: 20_000, monthlyMin: 0, opened: null }]);
});

it('notes that a saver was opened and paid this month, and removes it', async () => {
  const { state } = installFakeApi();
  state.savers = { money: MONEY, savers: [{ id: crypto.randomUUID(), ...SAVER }] };
  const user = open('/more/savers');
  await user.click(await screen.findByRole('button', { name: /Sample saver/ }));
  await user.click(screen.getByLabelText('Open'));
  await user.click(screen.getByRole('option', { name: 'I have it' }));
  await user.type(screen.getByLabelText('Ends on'), addDays(today(), 300));
  await user.type(screen.getByLabelText('In it now'), '200');
  await user.click(screen.getByLabelText(/^Payment for/));
  await user.click(screen.getByRole('option', { name: 'Made' }));
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Saver saved.')).toBeVisible();
  expect(state.savers.savers[0]?.opened).toEqual({
    endsOn: addDays(today(), 300),
    balance: 20_000,
    paidMonth: today().slice(0, 7),
  });
  expect(within(await card(/Pay in this month/)).queryByText('Sample saver')).toBeNull();

  await user.click(screen.getByRole('button', { name: /Sample saver/ }));
  await user.click(screen.getByRole('button', { name: 'Remove this saver' }));
  expect(await screen.findByText(/Add the savers you have/)).toBeVisible();
});

it('says why a saver is not used', async () => {
  const { state } = installFakeApi();
  const saver = (name: string, more: object) => ({
    id: crypto.randomUUID(),
    ...SAVER,
    name,
    ...more,
  });
  const ends = addDays(today(), 200);
  state.savers = {
    money: { ...MONEY, available: 1_000 },
    savers: [
      saver('Poor', { rate: '3' }),
      saver('Old', { opened: { endsOn: '2025-01-01', balance: 0, paidMonth: null } }),
      saver('Due', {
        monthlyMin: 2_500,
        withdrawals: false,
        opened: { endsOn: ends, balance: 0, paidMonth: null },
      }),
    ],
  };
  open('/more/savers');
  expect(
    await screen.findByRole('button', { name: /Poor.*easy access pays more.*Not used/ }),
  ).toBeVisible();
  expect(screen.getByText(/^Old has ended/)).toBeVisible();
  expect(screen.getByText(/not enough money for the payments that are due/)).toBeVisible();
  expect(screen.getByRole('button', { name: /Due.*locked until.*Not needed/ })).toBeVisible();
});
