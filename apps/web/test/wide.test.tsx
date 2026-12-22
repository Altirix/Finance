import { londonDay, monthsBefore, type Holding } from '@finance/core';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { pageBehind } from '../src/app/panels';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { installFakeApi } from './fake-api';

const TODAY = londonDay(new Date());
const FUND: Holding = {
  instrumentId: '00000000-0000-4000-8000-000000000001',
  name: 'Example Fund',
  symbol: 'EXFD',
  kind: 'fund',
  quantity: '1.5',
  cost: 40_000,
  value: 50_000,
};

/** A window as wide as a desktop's (test/setup.ts answers for a phone's). */
function widen() {
  const phone = window.matchMedia;
  vi.stubGlobal('matchMedia', (query: string) => ({
    ...phone(query),
    matches: query.includes('min-width'),
  }));
}

function open(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

function addAccounts(api: ReturnType<typeof installFakeApi>) {
  const shared = { institution: 'trading212', currency: 'GBP' } as const;
  api.add({
    ...shared,
    name: 'Sample pension',
    type: 'pension_workplace',
    value: { date: TODAY, amount: 50_000 },
  });
  return api.add(
    {
      ...shared,
      name: 'Sample ISA',
      type: 'isa_stocks',
      value: { date: monthsBefore(TODAY, 6), amount: 100_000 },
    },
    [FUND],
  );
}

const names = (box: HTMLElement) =>
  within(box)
    .getAllByRole('heading')
    .map((h) => h.textContent);

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

describe('on a wide window', () => {
  it('shows the split, its amounts and the growth beside the overview', async () => {
    addAccounts(installFakeApi());
    widen();
    open('/overview');
    const side = await screen.findByRole('complementary');
    await within(side).findByRole('heading', { name: 'How it grew' });
    // The growth loads last and still comes after what was there.
    expect(names(side)).toEqual(['Share of the total', 'How it grew']);
    expect(within(side).getByText(/£.?500\.00/)).toBeInTheDocument();
  });

  it('keeps the accounts and their main action in the main column', async () => {
    addAccounts(installFakeApi());
    widen();
    open('/accounts');
    const side = await screen.findByRole('complementary');
    expect(await screen.findByRole('link', { name: /Sample ISA/ })).toBeInTheDocument();
    expect(within(side).getByRole('link', { name: /Money in and out/ })).toBeInTheDocument();
    expect(within(side).queryByRole('link', { name: /Sample ISA/ })).toBeNull();
    expect(within(side).queryByRole('link', { name: 'Add account' })).toBeNull();
    expect(screen.getAllByRole('link', { name: 'Add account' })).toHaveLength(1);
  });

  it('shows the stored values beside an account, and its holdings in the main column', async () => {
    const id = addAccounts(installFakeApi());
    widen();
    open(`/accounts/${id}`);
    const side = await screen.findByRole('complementary');
    await within(side).findByRole('heading', { name: 'How it grew' });
    expect(names(side)).toEqual(['How it grew', 'Values', 'Manage']);
    expect(screen.getByRole('heading', { name: 'Holdings' })).toBeInTheDocument();
    expect(within(side).queryByRole('heading', { name: 'Holdings' })).toBeNull();
  });

  it('shows the gains beside the holdings, with the way to the tax years', async () => {
    addAccounts(installFakeApi());
    widen();
    open('/holdings');
    const side = await screen.findByRole('complementary');
    expect(await within(side).findByRole('link', { name: 'By tax year' })).toHaveAttribute(
      'href',
      '/holdings/gains',
    );
    expect(within(side).getByText('Unrealised')).toBeInTheDocument();
  });
});

describe('the tax screens on a wide window', () => {
  it('puts the tax year and the interest beside the allowances', async () => {
    installFakeApi();
    widen();
    open('/allowances');
    const side = await screen.findByRole('complementary');
    await within(side).findByRole('heading', { name: 'Tax year' });
    expect(names(side)).toEqual([
      'Tax year',
      'Taxable interest',
      'Taxable dividends',
      'Capital gains',
    ]);
    expect(screen.getByRole('heading', { name: 'All ISAs' })).toBeInTheDocument();
    expect(within(side).queryByRole('heading', { name: 'All ISAs' })).toBeNull();
  });

  it('puts the choice of account beside the money in and out', async () => {
    addAccounts(installFakeApi());
    widen();
    open('/accounts/paid');
    const side = await screen.findByRole('complementary');
    expect(await within(side).findByRole('combobox', { name: /Account/ })).toBeInTheDocument();
  });
});

describe('a panel on a wide window', () => {
  it('opens a form beside its page, and Close and Escape leave the page', async () => {
    addAccounts(installFakeApi());
    widen();
    open('/accounts');
    const user = userEvent.setup();
    for (const close of [
      () => user.click(screen.getByRole('link', { name: 'Close' })),
      () => user.keyboard('{Escape}'),
    ]) {
      await user.click(await screen.findByRole('link', { name: 'Add account' }));
      expect(await screen.findByLabelText('Name')).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'New account' })).toBeInTheDocument();
      expect(await screen.findByRole('link', { name: /Sample ISA/ })).toBeInTheDocument();
      await close();
      await waitFor(() => expect(screen.queryByLabelText('Name')).toBeNull());
      expect(await screen.findByRole('link', { name: /Sample ISA/ })).toBeInTheDocument();
    }
  });

  it('is used for forms, what an account manages and the pages under More only', () => {
    expect(pageBehind('/accounts/new')).toBe('/accounts');
    expect(pageBehind('/accounts/a1/edit')).toBe('/accounts/a1');
    expect(pageBehind('/overview/values/new')).toBe('/overview');
    for (const part of ['transfer/new', 'import', 'prices'])
      expect(pageBehind(`/accounts/a1/${part}`)).toBe('/accounts/a1');
    expect(pageBehind('/more/connections/c1')).toBe('/more');
    for (const page of ['/accounts', '/accounts/a1', '/accounts/paid', '/holdings/gains', '/more'])
      expect(pageBehind(page)).toBeNull();
  });
});

describe('on a phone', () => {
  it('opens a form as a screen of its own', async () => {
    addAccounts(installFakeApi());
    open('/accounts/new');
    expect(await screen.findByLabelText('Name')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Sample ISA/ })).toBeNull();
  });

  it('has no side column and keeps the split without amounts', async () => {
    addAccounts(installFakeApi());
    open('/overview');
    const split = await screen.findByRole('list', { name: 'Share of the total' });
    expect(split).not.toHaveTextContent('£');
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});
