import { addDays, londonDay, type IndexPrice, type NewAccount } from '@finance/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { installFakeApi } from './fake-api';

const TODAY = londonDay(new Date());
const ago = (days: number) => addDays(TODAY, -days);
const ISA: NewAccount = {
  name: 'Sample ISA',
  institution: 'trading212',
  type: 'isa_stocks',
  currency: 'GBP',
  value: { date: ago(60), amount: 100_000 },
};
/** 100 for a hundred days, then 110 for the last twenty. */
const PRICES: IndexPrice[] = Array.from({ length: 121 }, (_, i) => ({
  date: ago(120 - i),
  price: i < 100 ? '100' : '110',
}));

function open(path = '/overview/growth') {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
  return userEvent.setup();
}

/** An ISA that went from 1,000.00 to `value`. */
function start(value: number, payments = [{ date: ago(90), amount: 100 }]) {
  const api = installFakeApi();
  api.state.indexPrices = PRICES;
  const id = api.add(ISA, [], payments);
  api.state.accounts.get(id)?.values.push({ date: ago(1), amount: value, source: 'file' });
  return api;
}

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

describe('how it grew', () => {
  it('opens from the overview and says how far ahead the investments are', async () => {
    start(115_000);
    const user = open('/overview');
    await user.click(await screen.findByRole('link', { name: /How it grew/ }));
    const figures = within(
      await screen.findByRole('region', { name: 'Beside the FTSE All-World' }),
    );
    const rows = figures.getAllByRole('listitem').map((row) => row.textContent);
    expect(rows[0]).toMatch(/^Ahead.*\+£.50\.00$/);
    expect(rows[1]).toContain('1,150.00');
    expect(rows[2]).toContain('1,100.00');
    expect(rows[3]).toContain('+15.0%');
    expect(rows[4]).toContain('+10.0%');
    const account = screen.getByRole('link', { name: /Sample ISA/ });
    expect(account).toHaveTextContent('+15.0% · index +10.0%');
    expect(account).toHaveTextContent('+£ 50.00');
    await user.click(screen.getByRole('radio', { name: 'Index' }));
    const chart = screen.getByRole('slider');
    fireEvent.keyDown(chart, { key: 'End' });
    expect(chart.getAttribute('aria-valuetext')).toContain('ahead +£\u202f50.00');
    expect(screen.queryByText(/No payments are recorded/)).not.toBeInTheDocument();
  });

  it('says when they are behind, or level', async () => {
    const api = start(104_000, []);
    const user = open();
    expect(await screen.findByText('Behind')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'About these figures' }));
    expect(screen.getByText(/No payments are recorded for Sample ISA/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    const [stored] = api.state.accounts.values();
    stored?.values.push({ date: TODAY, amount: 110_000, source: 'file' });
    await queryClient.invalidateQueries();
    expect(await screen.findByText('Level')).toBeInTheDocument();
  });

  it('lists the account that is furthest ahead first', async () => {
    const api = start(115_000);
    const id = api.add({ ...ISA, name: 'Better ISA' });
    api.state.accounts.get(id)?.values.push({ date: ago(1), amount: 130_000, source: 'file' });
    open();
    const list = within(
      await screen.findByRole('region', { name: 'Ahead of the index or behind' }),
    );
    const names = list.getAllByRole('link').map((row) => row.textContent);
    // They lead to this same page: none of them is the one that is open.
    for (const row of list.getAllByRole('link')) expect(row).not.toHaveAttribute('aria-current');
    expect(names[0]).toContain('Better ISA');
    expect(names[1]).toContain('Sample ISA');
  });

  it('compares with another index', async () => {
    const api = start(115_000);
    const user = open();
    await user.click(await screen.findByRole('combobox', { name: 'Index' }));
    await user.click(screen.getByRole('option', { name: 'S&P 500' }));
    expect(await screen.findByRole('region', { name: 'Beside the S&P 500' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'About these figures' }));
    expect(screen.getByText(/Vanguard S&P 500 \(VUAG\)/)).toBeInTheDocument();
    expect(api.state.benchmark).toBe('sp500');
  });

  it('keeps to the chosen period', async () => {
    start(115_000);
    const user = open();
    await user.click(await screen.findByRole('button', { name: 'About these figures' }));
    expect(screen.getByText(/nothing before that day is/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('radio', { name: '1 month' }));
    await user.click(screen.getByRole('button', { name: 'About these figures' }));
    await vi.waitFor(() =>
      expect(screen.queryByText(/nothing before that day is/)).not.toBeInTheDocument(),
    );
  });

  it('explains what is missing before there is anything to compare', async () => {
    const api = installFakeApi();
    api.state.pricesReady = false;
    const home = api.add({ ...ISA, type: 'home', institution: 'other' });
    open();
    // Without growth there is nothing to compare, so the server's key does not matter yet.
    expect(await screen.findByText(/starts with the first value/)).toBeInTheDocument();
    expect(screen.queryByText(/no key for prices/)).not.toBeInTheDocument();
    api.state.accounts.delete(home);
    api.add({ ...ISA, value: { date: TODAY, amount: 100_000 } });
    await queryClient.invalidateQueries();
    expect(await screen.findByText(/no key for prices/)).toBeInTheDocument();
    expect(screen.getByText(/starts once there are prices/)).toBeInTheDocument();
    api.state.pricesReady = true;
    await queryClient.invalidateQueries();
    expect(await screen.findByText(/no prices of the index yet/)).toBeInTheDocument();
    api.state.indexPrices = PRICES;
    await queryClient.invalidateQueries();
    expect(await screen.findByText('The chart starts with the second value.')).toBeInTheDocument();
    expect(screen.getByText('Needs a second value')).toBeInTheDocument();
  });

  it('shows one account, by its address or the choice at the top', async () => {
    const api = start(115_000);
    const id = api.add({ ...ISA, name: 'Better ISA' });
    api.state.accounts.get(id)?.values.push({ date: ago(1), amount: 130_000, source: 'file' });
    const user = open();
    const list = within(
      await screen.findByRole('region', { name: 'Ahead of the index or behind' }),
    );
    await user.click(list.getByRole('link', { name: /Better ISA/ }));
    const made = await screen.findByRole('region', { name: 'Where it comes from' });
    await vi.waitFor(() => expect(made).toHaveTextContent(/Growth\+£.300\.00/));
    expect(screen.getByRole('region', { name: /^Beside/ })).toHaveTextContent(/Ahead.*200\.00/);
    expect(screen.queryByRole('radio', { name: 'Index' })).toBeNull();
    await user.click(screen.getByLabelText('Account'));
    await user.click(screen.getByRole('option', { name: 'All accounts' }));
    expect(await screen.findByRole('radio', { name: 'Index' })).toBeVisible();
  });

  it('offers to try again when it could not be read', async () => {
    installFakeApi().state.offline = true;
    open();
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
