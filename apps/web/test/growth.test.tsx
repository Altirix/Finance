import {
  FIRST_TAX_YEAR,
  londonDay,
  monthsBefore,
  taxYearName,
  taxYearOf,
  taxYearStart,
  type Holding,
  type NewAccount,
  type PastValues,
  type YearGains,
} from '@finance/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { niceScale } from '../src/components/HistoryChart';
import { formatChange, formatPercent, formatShort } from '../src/components/money';
import { installFakeApi } from './fake-api';

const TODAY = londonDay(new Date());
const ago = (months: number) => monthsBefore(TODAY, months);
const ISA: NewAccount = {
  name: 'Sample ISA',
  institution: 'trading212',
  type: 'isa_stocks',
  currency: 'GBP',
  value: { date: ago(6), amount: 100_000 },
};
const FUND: Holding = {
  instrumentId: '00000000-0000-4000-8000-000000000001',
  name: 'Example Fund',
  symbol: 'EXFD',
  kind: 'fund',
  quantity: '1.5',
  cost: 40_000,
  value: 50_000,
};

const year = (change: Partial<YearGains>): YearGains => ({
  year: 2026,
  sheltered: false,
  realised: 0,
  proceeds: 0,
  dividends: 0,
  unknownSales: 0,
  ...change,
});

function open(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
  return userEvent.setup();
}

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

/** An ISA with a payment: 1,000.00 to 1,100.00, then 500.00 paid in and 1,680.00. */
function addGrownIsa(api: ReturnType<typeof installFakeApi>) {
  const id = api.add(ISA, [FUND], [{ date: ago(2), kind: 'contribution', amount: 50_000 }]);
  api.state.accounts
    .get(id)
    ?.values.push(
      { date: ago(3), amount: 110_000, source: 'file' },
      { date: ago(1), amount: 168_000, source: 'file' },
    );
  return id;
}

describe('growth', () => {
  it('shows what an account grew by, apart from what was paid in', async () => {
    const id = addGrownIsa(installFakeApi());
    const user = open(`/accounts/${id}`);
    await user.click(await screen.findByRole('link', { name: /How it grew/ }));
    const details = within(await screen.findByRole('region', { name: 'Where it comes from' }));
    const rows = details.getAllByRole('listitem').map((row) => row.textContent);
    expect(rows[1]).toMatch(/^Paid in£.500\.00$/);
    expect(rows[2]).toMatch(/^Growth\+£.180\.00$/);
    expect(screen.queryByText(/No payments are recorded/)).toBeNull();
  });

  it('reads the chart day by day with the arrow keys', async () => {
    const id = addGrownIsa(installFakeApi());
    const user = open(`/overview/growth?account=${id}`);
    const chart = await screen.findByRole('slider');
    expect(chart.getAttribute('aria-valuetext')).toMatch(/, growth \+£.180\.00$/);
    await user.click(screen.getByRole('radio', { name: 'Value' }));
    chart.focus();
    await user.keyboard('{ArrowLeft}');
    expect(chart.getAttribute('aria-valuetext')).toMatch(/value £.1,100\.00.*growth \+£.100\.00/);
    await user.keyboard('{Home}{ArrowLeft}');
    expect(chart).toHaveAttribute('aria-valuenow', '0');
    fireEvent.blur(chart);
    expect(chart).toHaveAttribute('aria-valuenow', '2');
  });

  it('shows the total over time on the overview, and changes it to the chosen period', async () => {
    const api = installFakeApi();
    addGrownIsa(api);
    // A bank account counts here, though it has no growth.
    api.add({ ...ISA, name: 'Everyday', type: 'current', value: { date: ago(4), amount: 20_000 } });
    const user = open('/overview');
    const worth = within(await screen.findByRole('region', { name: 'Value over time' }));
    const chart = worth.getByRole('slider');
    // Four days with a new value, and today.
    expect(chart).toHaveAttribute('aria-valuemax', '4');
    expect(chart.getAttribute('aria-valuetext')).toMatch(/^Today, value £.1,880\.00$/);
    chart.focus();
    await user.keyboard('{Home}');
    expect(chart.getAttribute('aria-valuetext')).toMatch(/value £.1,000\.00$/);
    const row = screen.getByRole('link', { name: /How it grew/ });
    expect(row).toHaveTextContent(/\+£.180\.00/);
    await user.click(worth.getByRole('radio', { name: '1 month' }));
    // Nothing new was recorded since: a flat line, and no growth.
    await vi.waitFor(() => expect(worth.getByRole('slider')).toHaveAttribute('aria-valuemax', '1'));
    expect(row).toHaveTextContent(/£.0\.00/);
  });

  it('names the chart net worth once something is owed, and takes it off', async () => {
    const api = installFakeApi();
    api.add(ISA);
    api.add({ ...ISA, name: 'Loan', type: 'loan', value: { date: ago(6), amount: -30_000 } });
    open('/overview');
    const chart = await screen.findByRole('slider', { name: /^Net worth over time/ });
    expect(chart.getAttribute('aria-valuetext')).toMatch(/value £.700\.00$/);
  });

  it('says when the chart starts while today has the only value', async () => {
    installFakeApi().add({ ...ISA, value: { date: TODAY, amount: 100_000 } });
    open('/overview');
    expect(
      await screen.findByText('The chart starts the day after the first value.'),
    ).toBeVisible();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('says so when no payments are recorded, and leaves bank accounts out', async () => {
    const api = installFakeApi();
    const id = api.add(ISA);
    api.state.accounts.get(id)?.values.push({ date: ago(1), amount: 90_000, source: 'manual' });
    const bank = api.add({ ...ISA, name: 'Everyday', type: 'current' });
    api.state.accounts.get(bank)?.values.push({ date: ago(1), amount: 5, source: 'manual' });
    const user = open('/overview');
    await user.click(await screen.findByRole('button', { name: 'About these figures' }));
    expect(await screen.findByText(/recorded for Sample ISA, so/)).toBeVisible();
    expect(screen.getByText('Growth leaves out bank and savings accounts.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('link', { name: 'Accounts' }));
    expect(await screen.findByRole('link', { name: /Sample ISA/ })).toHaveTextContent('−£');
    expect(screen.getByRole('link', { name: /Everyday/ })).not.toHaveTextContent('−£');
  });
});

describe('holdings', () => {
  it('adds up one fund over two accounts and opens it', async () => {
    const api = installFakeApi();
    api.add(ISA, [FUND]);
    api.add({ ...ISA, name: 'Second' }, [
      FUND,
      { ...FUND, instrumentId: '00000000-0000-4000-8000-000000000002', name: 'Coin', cost: null },
    ]);
    api.state.instruments.set(FUND.instrumentId, {
      name: FUND.name,
      symbol: FUND.symbol,
      currency: 'GBP',
      positions: [],
      history: [
        { date: ago(3), value: 40_000, cost: 40_000 },
        { date: ago(2), value: 45_000, cost: null },
        { date: ago(1), value: 0, cost: 0 },
      ],
      orders: [
        {
          id: FUND.instrumentId,
          accountName: 'Sample ISA',
          side: 'sell',
          date: ago(1),
          quantity: '3',
          unitPrice: '300',
          priceCurrency: 'GBP',
          total: 90_000,
        },
      ],
      gains: {
        unrealised: 0,
        matched: false,
        years: [year({ realised: 12_000, proceeds: 90_000, dividends: 500 })],
      },
    });
    const user = open('/holdings');
    const row = await screen.findByRole('link', { name: /Example Fund/ });
    expect(row).toHaveTextContent(/3 EXFD.*1,000\.00.*\+£.200\.00 \+25\.0%.*67%/);
    expect(screen.getByRole('link', { name: /Coin/ })).toHaveTextContent('Cost not known');
    expect(screen.getByText(/without 1 of unknown cost/)).toBeVisible();
    await user.click(row);
    expect(await screen.findByText('Not held any more')).toBeVisible();
    const gains = within(screen.getByRole('region', { name: 'Gains' }));
    const rows = gains.getAllByRole('listitem').map((r) => r.textContent);
    expect(rows[0]).toMatch(/^Realised.*\+£.120\.00$/);
    expect(rows[3]).toMatch(/^Total\+£.125\.00$/);
    expect(screen.getByText('2026-27')).toBeVisible();
    expect(screen.getByText('Sold 3')).toBeVisible();
    expect(screen.getByRole('slider', { name: /Value over time/ })).toBeVisible();
  });

  it('says how holdings come in while there are none', async () => {
    installFakeApi();
    open('/holdings');
    expect(await screen.findByText('No holdings yet')).toBeVisible();
    await vi.waitFor(() => expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull());
    expect(screen.queryByRole('link', { name: /Overlap/ })).toBeNull();
  });
});

describe('gains', () => {
  it('splits a tax year by whether it is in an ISA, and changes year', async () => {
    const { state } = installFakeApi();
    const now = taxYearOf(TODAY);
    const { instrumentId, name } = FUND;
    state.gains = {
      holdings: [
        {
          instrumentId,
          name,
          held: true,
          unrealised: 4_000,
          matched: true,
          years: [
            year({ year: now, realised: 3_000, proceeds: 9_000 }),
            year({ year: now, sheltered: true, realised: -1_000, proceeds: 2_000 }),
            year({ year: now - 1, proceeds: 700, unknownSales: 1 }),
          ],
        },
      ],
      otherDividends: [year({ year: now, sheltered: true, dividends: 250 })],
    };
    state.sales = [
      {
        instrumentId,
        name,
        instrumentKind: 'fund',
        sales: [{ date: taxYearStart(now), quantity: '1', proceeds: 9_000, cost: 6_000 }],
        unknown: [{ side: 'sell', date: taxYearStart(now - 1), quantity: '1', total: 700 }],
      },
    ];
    const user = open('/holdings/gains');
    const region = (title: string) => within(screen.getByRole('region', { name: title }));
    expect(await screen.findByRole('region', { name: 'Outside ISAs and pensions' })).toBeVisible();
    expect(screen.getByText('Without 1 sale of unknown cost')).toBeVisible();
    expect(region('All time').getByText(/\+£.40\.00/)).toBeVisible();
    // One sale has no known cost, so there is no total to give.
    expect(region('All time').getByText('Not known')).toBeVisible();
    expect(region('Outside ISAs and pensions').getByText(/\+£.30\.00/)).toBeVisible();
    expect(region('In ISAs and pensions').getByText(/−£.10\.00/)).toBeVisible();
    expect(region(`Holdings in ${taxYearName(now)}`).getByRole('link')).toHaveTextContent('20.00');
    expect(screen.getByText('Other dividends')).toBeVisible();

    await user.click(screen.getByRole('combobox', { name: 'Tax year' }));
    await user.click(screen.getByRole('option', { name: taxYearName(now - 1) }));
    expect(screen.queryByRole('region', { name: 'In ISAs and pensions' })).toBeNull();
    expect(await screen.findByText(/orders are missing/)).toBeVisible();
  });

  it('has no rows of zeros before there is anything to gain on', async () => {
    installFakeApi();
    open('/holdings/gains');
    expect(await screen.findByText('No gains yet')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'All time' })).toBeNull();
  });

  it('gives the gains alone for a year before the tax limits it knows', async () => {
    const { state } = installFakeApi();
    const before = FIRST_TAX_YEAR - 1;
    const sold = year({ year: before, realised: 3_000, proceeds: 9_000 });
    state.gains = {
      holdings: [{ ...FUND, held: false, unrealised: null, matched: true, years: [sold] }],
      otherDividends: [],
    };
    open(`/holdings/gains?year=${before}`);
    expect(await screen.findByText('Sold for')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Tax' })).toBeNull();
    expect(screen.queryByLabelText('Your income tax band')).toBeNull();
  });
});

describe('figures', () => {
  it('picks round amounts for the scale', () => {
    expect(niceScale([101_000, 168_000])).toEqual({ low: 100_000, high: 200_000, step: 50_000 });
    expect(niceScale([100_000, 100_000])).toMatchObject({ low: 100_000, high: 105_000 });
    const { low, high } = niceScale([-250, 900]);
    expect([low <= -250, high >= 900]).toEqual([true, true]);
    expect(niceScale([0, 0])).toMatchObject({ low: 0 });
  });

  it('writes changes with a sign', () => {
    expect(formatChange(1_250, 'GBP')).toBe('+£\u202f12.50');
    expect(formatChange(0, 'GBP')).toBe('£\u202f0.00');
    expect(formatPercent(-0.1234)).toBe('−12.3%');
    expect(formatPercent(0.0001)).toBe('0.0%');
    expect(formatShort(1_250_000, 'GBP')).toBe('£12.5K');
  });
});

describe('values before the first read', () => {
  const past = (accountId: string, change: Partial<PastValues> = {}): PastValues => ({
    accountId,
    from: ago(6),
    until: ago(1),
    unpriced: [],
    estimated: [],
    withoutCash: false,
    ...change,
  });

  it('says which values are worked out, and what makes them an estimate', async () => {
    const api = installFakeApi();
    const id = addGrownIsa(api);
    api.state.past = [
      past(id, { estimated: ['Example Fund'], unpriced: ['Example Share'], withoutCash: true }),
    ];
    open(`/accounts/${id}`);
    const note = await screen.findByText(/are worked out from orders, payments and daily prices/);
    expect(note).toHaveTextContent('the orders of Example Fund do not add up');
    expect(note).toHaveTextContent('The cash of those days is not known');
    expect(note).toHaveTextContent('Days with Example Share are missing');
    expect(within(note).getByRole('link')).toHaveAttribute('href', `/accounts/${id}/prices`);
  });

  it('says what it waits for when nothing could be worked out', async () => {
    const api = installFakeApi();
    const id = api.add(ISA);
    api.state.past = [past(id, { from: null, unpriced: ['Example Fund', 'Example Share'] })];
    open(`/accounts/${id}`);
    const note = await screen.findByText(/The past waits for daily prices of/);
    expect(note).toHaveTextContent('Example Fund and Example Share');
  });

  it.each(['/overview', '/overview/growth'])('names the accounts on %s', async (path) => {
    const api = installFakeApi();
    const id = addGrownIsa(api);
    const other = api.add({ ...ISA, name: 'Other ISA' });
    api.state.past = [past(id, { estimated: ['Example Fund'] }), past(other)];
    open(path);
    const note = await screen.findByText(/Before the first read of/);
    expect(note).toHaveTextContent('Sample ISA and Other ISA');
    expect(note).toHaveTextContent('Those of Sample ISA are an estimate.');
  });
});
