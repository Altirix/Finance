import type { OverlapAnswer } from '@finance/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { installFakeApi } from './fake-api';

const part = (name: string, rest: Partial<OverlapAnswer['parts'][number]> = {}) => ({
  id: crypto.randomUUID(),
  of: 'holding' as const,
  name,
  value: 50_000,
  standIn: null,
  asOf: '2026-11-30',
  waiting: false,
  ...rest,
});
const ANSWER: OverlapAnswer = {
  total: 200_000,
  known: 100_000,
  companies: [
    { name: 'Alpha Inc', country: 'US', amount: 30_000, parts: 2 },
    { name: 'Beta PLC', country: null, amount: 200, parts: 1 },
  ],
  countries: [
    { country: 'US', amount: 30_000 },
    { country: null, amount: 200 },
  ],
  sectors: [{ sector: 'technology', amount: 30_200 }],
  pairs: [{ a: 'World ETF', b: 'America ETF', percent: 62 }],
  parts: [
    part('World ETF'),
    part('New ETF', { asOf: null, waiting: true }),
    part('Pension', { of: 'account', asOf: null }),
    part('Old pension', { of: 'account', standIn: 'mix_60' }),
  ],
};

function open(answer: OverlapAnswer | null, path = '/holdings/overlap') {
  const api = installFakeApi();
  api.state.overlap = answer;
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
  return { api, user: userEvent.setup() };
}
const rowsOf = (name: string) =>
  within(screen.getByRole('region', { name }))
    .getAllByRole('listitem')
    .map((row) => row.textContent);

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

describe('overlap', () => {
  it('shows what the funds hold together', async () => {
    const { user } = open(ANSWER);
    expect(await screen.findByText(/£.1,000\.00 looked into, of £.2,000\.00/)).toBeVisible();
    expect(screen.getByText(/^Pension has no list yet/)).toBeVisible();
    expect(rowsOf('In the same companies')[0]).toMatch(/World ETF.*and America ETF.*62%/);
    const companies = rowsOf('Inside your funds');
    expect(companies[0]).toMatch(/Alpha Inc.*30% · held in 2 places.*300\.00/);
    expect(companies[1]).toMatch(/Beta PLC<1%£/);
    await user.click(screen.getByRole('radio', { name: 'Countries' }));
    expect(rowsOf('Inside your funds')[0]).toContain('United States');
    expect(rowsOf('Inside your funds')[1]).toContain('Not known');
    await user.click(screen.getByRole('radio', { name: 'Sectors' }));
    expect(rowsOf('Inside your funds')[0]).toContain('Technology');
  });

  it('says where each list comes from, and lets one be chosen', async () => {
    const { api, user } = open(ANSWER);
    await user.click(await screen.findByRole('button', { name: /Fund lists/ }));
    const sources = rowsOf('Funds and pensions');
    expect(sources[0]).toMatch(/its own list of 30 Nov.*Its own/);
    expect(sources[1]).toContain('being read');
    expect(sources[2]).toMatch(/no list, so choose a fund like it.*None/);
    expect(sources[3]).toMatch(/the list of 30 Nov.*Mixed, 60% shares/);
    await user.click(screen.getByRole('combobox', { name: 'Pension' }));
    await user.click(screen.getByRole('option', { name: 'United States, S&P 500' }));
    const id = ANSWER.parts[2]?.id;
    await vi.waitFor(() =>
      expect(api.state.standIns).toEqual([{ of: 'account', id, standIn: 'sp500' }]),
    );
    await user.click(screen.getByRole('combobox', { name: 'Old pension' }));
    await user.click(screen.getByRole('option', { name: 'Its own' }));
    await vi.waitFor(() => expect(api.state.standIns.at(-1)?.standIn).toBeNull());
  });

  it('says so when there is nothing to look into', async () => {
    open(null);
    expect(await screen.findByText('Nothing to look into yet')).toBeInTheDocument();
  });

  it('leaves out empty parts until the first list is read', async () => {
    const none = { companies: [], countries: [], sectors: [], pairs: [] };
    const { user } = open({ ...ANSWER, ...none, known: 0 });
    await user.click(await screen.findByRole('button', { name: /Fund lists/ }));
    expect(screen.getByRole('region', { name: 'Funds and pensions' })).toBeInTheDocument();
    expect(screen.queryByText('Inside your funds')).not.toBeInTheDocument();
  });
});
