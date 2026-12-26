import type { HistoryGap, ImportReport, NewAccount } from '@finance/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { installFakeApi } from './fake-api';

const ACCOUNT: NewAccount = {
  name: 'Sample ISA',
  institution: 'ajbell',
  type: 'isa_stocks',
  currency: 'GBP',
  value: { date: '2026-01-05', amount: 100_000 },
};

const REPORT: ImportReport = {
  files: [
    {
      name: 'cash.csv',
      kind: 'AJ Bell cash statement',
      from: '2026-01-05',
      to: '2026-02-05',
      skipped: [{ line: 7, text: 'Something new' }],
    },
  ],
  orders: { added: 3, known: 2 },
  cashFlows: { added: 1, known: 0, typed: 1 },
  holdings: [{ name: 'Example Global ETF', quantity: '12.5' }],
  incomplete: ['Example Mining PLC'],
  names: [],
  known: [],
  gap: null,
};

const HELD = { instrumentId: crypto.randomUUID(), name: 'Example Global ETF' };

function open(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
  return userEvent.setup();
}

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

describe('importing files', () => {
  it('shows what the files hold first, and imports after a yes', async () => {
    const { state, add } = installFakeApi();
    state.report = REPORT;
    const user = open(`/accounts/${add(ACCOUNT)}`);
    await user.click(await screen.findByRole('link', { name: 'Import files' }));
    await user.upload(await screen.findByLabelText('CSV files'), [
      new File(['a'], 'cash.csv', { type: 'text/csv' }),
      new File(['b'], 'trades.csv', { type: 'text/csv' }),
    ]);
    const found = await screen.findByRole('region', { name: 'Found' });
    expect(found).toHaveTextContent('3 new');
    expect(found).toHaveTextContent('2 already here');
    expect(found).toHaveTextContent('1 you typed in already');
    expect(screen.getByRole('region', { name: /Left out/ })).toHaveTextContent(
      'Line 7 of cash.csv',
    );
    expect(screen.getByText(/More was sold than bought: Example Mining PLC/)).toBeVisible();
    expect(state.imported).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByText('Imported 3 orders and 1 payment.')).toBeVisible();
    expect(state.imported).toEqual([['cash.csv', 'trades.csv']]);
  });

  it("shows the server's reason for a file it cannot read", async () => {
    const { state, add } = installFakeApi();
    state.report = 'x.csv (line 3): Date should be a date.';
    const user = open(`/accounts/${add(ACCOUNT)}/import`);
    await user.upload(
      await screen.findByLabelText('CSV files'),
      new File(['a'], 'x.csv', { type: 'text/csv' }),
    );
    expect(await screen.findByText('x.csv (line 3): Date should be a date.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
  });

  it('is offered only where the app can read the files', async () => {
    const { add } = installFakeApi();
    open(`/accounts/${add({ ...ACCOUNT, institution: 'kraken', type: 'crypto' })}`);
    await screen.findByRole('button', { name: /Set a goal/ });
    expect(screen.queryByRole('link', { name: 'Import files' })).toBeNull();
  });
});

describe('missing history', () => {
  const GAP: HistoryGap = {
    units: [
      { name: 'Example Chips PLC', side: 'buy', quantity: '10', before: '2022-02-14' },
      { name: 'Example Mining PLC', side: 'buy', quantity: '3', before: null },
      { name: 'Example Old PLC', side: 'sell', quantity: '4', before: null },
    ],
    costs: ['Example Devices, Inc.'],
    payments: { before: '2023-03-01' },
    dismissed: false,
  };
  const DEVICES = crypto.randomUUID();
  const setUp = (gap: HistoryGap | null) => {
    const { state, add } = installFakeApi();
    const id = add(ACCOUNT);
    const stored = state.accounts.get(id);
    if (stored === undefined) throw new Error('no account');
    stored.gap = gap;
    return { state, user: open(`/accounts/${id}`) };
  };
  const upload = async () =>
    userEvent.upload(
      await screen.findByLabelText('CSV files'),
      new File(['a'], 'old.csv', { type: 'text/csv' }),
    );

  it('is offered at Robinhood only beside a connection', async () => {
    const { state, add } = installFakeApi();
    const accountId = add({ ...ACCOUNT, name: 'Sample dealing', institution: 'robinhood' });
    const connect = (accounts: { id: string; name: string }[]) => {
      state.connections = [
        {
          id: crypto.randomUUID(),
          connector: 'snaptrade',
          name: 'My brokers',
          accounts,
          lastReadAt: null,
          problem: null,
          reading: false,
        },
      ];
    };
    connect([]);
    open(`/accounts/${accountId}`);
    await screen.findByRole('heading', { name: 'Manage' });
    expect(screen.queryByRole('link', { name: 'Import files' })).toBeNull();
    connect([{ id: accountId, name: 'Sample dealing' }]);
    await queryClient.invalidateQueries();
    expect(await screen.findByRole('link', { name: 'Import files' })).toBeVisible();
  });

  it('is named on the account, and leads to the files that fill it in', async () => {
    const { state, user } = setUp(GAP);
    state.report = {
      ...REPORT,
      incomplete: [],
      names: [{ name: 'EXAMPLE DEVICES INC COM', into: DEVICES }],
      known: [{ instrumentId: DEVICES, name: 'Example Devices, Inc.' }],
    };
    const row = await screen.findByRole('link', { name: /Add missing history/ });
    expect(row).toHaveTextContent('No orders or payments from before 1 Mar 2023');
    await user.click(row);
    const missing = await screen.findByRole('region', { name: 'Missing here' });
    expect(missing).toHaveTextContent('Bought or moved in before 14 Feb 2022.');
    expect(missing).toHaveTextContent('no order that says when it was bought');
    expect(missing).toHaveTextContent('No order says when it went.');
    expect(missing).toHaveTextContent('before the first payment on 1 Mar 2023');
    expect(missing).toHaveTextContent('Cost of Example Devices, Inc.');

    await upload();
    expect(await screen.findByText('With these files nothing is missing any more.')).toBeVisible();
    const name = screen.getByLabelText('EXAMPLE DEVICES INC COM');
    expect(name).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByText(/^Imported 3 orders/)).toBeVisible();
    expect(state.names).toEqual([{ name: 'EXAMPLE DEVICES INC COM', into: DEVICES }]);
  });

  it('looks at the files again when a name stands for something else', async () => {
    const { state, user } = setUp(GAP);
    const gap: HistoryGap = { units: [], costs: [], payments: { before: null }, dismissed: false };
    state.report = {
      ...REPORT,
      names: [
        { name: 'EXAMPLE DEVICES INC COM', into: DEVICES },
        { name: 'EXAMPLE OTHER', into: null },
      ],
      known: [{ instrumentId: DEVICES, name: 'Example Devices, Inc.' }],
      gap,
    };
    await user.click(await screen.findByRole('link', { name: /Add missing history/ }));
    await upload();
    const left = await screen.findByRole('region', { name: 'Still missing after this import' });
    expect(left).toHaveTextContent('no payment is on record');
    await user.click(screen.getByRole('combobox', { name: 'EXAMPLE DEVICES INC COM' }));
    await user.click(screen.getByRole('option', { name: 'None of these' }));
    await vi.waitFor(() =>
      expect(state.names).toEqual([
        { name: 'EXAMPLE DEVICES INC COM', into: null },
        { name: 'EXAMPLE OTHER', into: null },
      ]),
    );
    expect(state.imported).toEqual([]);
  });

  it('can be left as it is', async () => {
    const { state, user } = setUp({ ...GAP, payments: null, costs: [] });
    await user.click(await screen.findByRole('link', { name: /Add missing history/ }));
    await user.click(await screen.findByRole('button', { name: /Stop reminding me/ }));
    await vi.waitFor(() =>
      expect(screen.queryByRole('button', { name: /Stop reminding me/ })).toBeNull(),
    );
    expect([...state.accounts.values()][0]?.gap?.dismissed).toBe(true);
    expect(screen.getByRole('region', { name: 'Missing here' })).toBeVisible();
  });

  it('can be a cost alone', async () => {
    setUp({ ...GAP, units: [], payments: null });
    const row = await screen.findByRole('link', { name: /Add missing history/ });
    expect(row).toHaveTextContent('The cost of 1 holding is not known');
  });

  it('is not spoken of when there is none', async () => {
    setUp(null);
    await screen.findByRole('link', { name: 'Import files' });
    expect(screen.queryByText(/missing history/i)).toBeNull();
  });
});

describe('prices', () => {
  const setUp = () => {
    const { state, add } = installFakeApi();
    const id = add(ACCOUNT);
    const stored = state.accounts.get(id);
    if (stored === undefined) throw new Error('no account');
    stored.prices = { ready: true, items: [{ ...HELD, listing: null, latest: null }] };
    state.listings = [
      { code: 'EXGL.LSE', name: 'Example Global', currency: 'GBX', isin: 'IE00EXAMPL12' },
    ];
    return { state, stored, user: open(`/accounts/${id}/prices`) };
  };

  const pick = async (user: ReturnType<typeof open>) => {
    await user.click(await screen.findByRole('button', { name: /Example Global ETF/ }));
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.getByLabelText('Search')).toHaveValue('Example Global ETF');
    await user.click(sheet.getByRole('button', { name: 'Search' }));
    await user.click(await sheet.findByRole('button', { name: /EXGL.LSE/ }));
  };

  it('sets where the price of a holding comes from', async () => {
    const { state, user } = setUp();
    await pick(user);
    expect(await screen.findByText('Price source saved.')).toBeVisible();
    expect(state.chosen).toEqual([{ instrumentId: HELD.instrumentId, code: 'EXGL.LSE' }]);
  });

  it('says what to do while a holding has no price', async () => {
    const { state, stored, user } = setUp();
    expect(await screen.findByText(/once everything in it has a price/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'the account' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/accounts\/[^/]+$/),
    );
    state.listings = [];
    await user.click(screen.getByRole('button', { name: /Example Global ETF/ }));
    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText(/Nothing found/)).toHaveTextContent('ISIN');

    const latest = { date: '2026-02-05', price: '5.63', currency: 'GBP' };
    stored.prices.items = [{ ...HELD, listing: 'GB00EXAMPL34.EUFUND', latest }];
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await queryClient.invalidateQueries();
    expect(await screen.findByText('£ 5.63')).toBeVisible();
    expect(screen.queryByText(/once everything in it has a price/)).toBeNull();
  });

  it('joins two names of one fund only after a yes', async () => {
    const { state, user } = setUp();
    const other = crypto.randomUUID();
    state.same = { instrumentId: other, name: 'Old Name ETF' };
    await pick(user);
    expect(await screen.findByText(/have the same ISIN/)).toBeVisible();
    expect(state.joined).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Join them' }));
    expect(await screen.findByText('Joined into one holding.')).toBeVisible();
    expect(state.joined).toEqual([HELD.instrumentId, other]);
  });

  it('keeps the two apart when asked, with the price source saved', async () => {
    const { state, user } = setUp();
    state.same = { instrumentId: crypto.randomUUID(), name: 'Old Name ETF' };
    await pick(user);
    await user.click(await screen.findByRole('button', { name: 'Keep them apart' }));
    expect(await screen.findByText('Price source saved.')).toBeVisible();
    expect(state.joined).toEqual([]);
  });
});
