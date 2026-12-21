import { londonDay, monthsBefore, type Holding } from '@finance/core';
import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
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
  it('shows the split, its amounts and the growth beside the accounts', async () => {
    addAccounts(installFakeApi());
    widen();
    open('/accounts');
    const side = await screen.findByRole('complementary');
    await within(side).findByRole('heading', { name: 'How it grew' });
    // The growth loads last and still comes after what was there.
    expect(names(side)).toEqual(['Share of the total', 'How it grew']);
    expect(within(side).getByRole('link', { name: 'Add account' })).toBeInTheDocument();
    expect(within(side).getByText(/£.?500\.00/)).toBeInTheDocument();
    expect(within(side).queryByRole('link', { name: /Sample ISA/ })).toBeNull();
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

describe('on a phone', () => {
  it('has no side column and keeps the split without amounts', async () => {
    addAccounts(installFakeApi());
    open('/accounts');
    const split = await screen.findByRole('list', { name: 'Share of the total' });
    expect(split).not.toHaveTextContent('£');
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});
