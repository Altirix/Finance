import {
  taxYearName,
  taxYearOf,
  taxYearStart,
  type NewAccount,
  type SalesOfHolding,
} from '@finance/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { today } from '../src/components/dates';
import { installFakeApi } from './fake-api';

const PENSION: NewAccount = {
  name: 'Work pension',
  institution: 'legalandgeneral',
  type: 'pension_workplace',
  currency: 'GBP',
  value: { date: '2026-01-05', amount: 1_000_000 },
};
const LIFETIME: NewAccount = { ...PENSION, name: 'My LISA', type: 'isa_lifetime' };
const thisYear = taxYearOf(today());

function open(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
  return userEvent.setup();
}
/** The name of a card on a page about one tax year. */
const NOW = taxYearName(thisYear);
const card = (name: string) => within(screen.getByRole('region', { name }));

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

describe('payments', () => {
  it('records a month of a pension, offers the tax relief, then repeats it', async () => {
    const { state, add } = installFakeApi();
    const id = add(PENSION);
    const user = open(`/accounts/${id}`);
    const saved = () =>
      (state.accounts.get(id)?.payments ?? []).map((p) => [p.kind, p.amount]).sort();
    const month = [
      ['contribution', 8_000],
      ['employer_contribution', 10_000],
      ['tax_relief', 2_000],
    ];

    await user.click(await screen.findByRole('button', { name: 'Add payment' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(saved()).toEqual([]);
    await user.type(screen.getByLabelText('You paid'), '80');
    await user.type(screen.getByLabelText('Employer paid'), '100');
    await user.click(screen.getByRole('button', { name: /20.00 tax relief/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(saved()).toEqual(month));

    expect(await screen.findByText('Employer payment')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Add payment' }));
    expect(await screen.findByText('Same as last time')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(saved()).toEqual([...month, ...month].sort()));
  });

  it('turns an imported payment into a transfer', async () => {
    const { state, add, pay } = installFakeApi();
    const id = add(LIFETIME);
    pay(id, { amount: 50_000, source: 'file', removable: false });
    const user = open(`/accounts/${id}`);
    await user.click(await screen.findByRole('button', { name: /Paid in/ }));
    expect(screen.queryByRole('button', { name: 'Remove this payment' })).toBeNull();
    await user.click(screen.getByLabelText('Kind'));
    await user.click(screen.getByRole('option', { name: 'Transfer in' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() =>
      expect(state.accounts.get(id)?.payments).toMatchObject([
        { kind: 'transfer_in', amount: 50_000 },
      ]),
    );
  });

  it('takes money out as an amount below zero', async () => {
    const { state, add } = installFakeApi();
    const id = add(LIFETIME);
    const user = open(`/accounts/${id}`);
    await user.click(await screen.findByRole('button', { name: 'Add payment' }));
    await user.type(screen.getByLabelText('Amount'), '25');
    await user.click(screen.getByLabelText('Kind'));
    await user.click(screen.getByRole('option', { name: 'Taken out' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() =>
      expect(state.accounts.get(id)?.payments).toMatchObject([{ amount: -2_500 }]),
    );
  });
});

it('saves the values of the accounts that were typed, in one go', async () => {
  const { state, add } = installFakeApi();
  const isa = add(LIFETIME);
  const pension = add(PENSION);
  const user = open('/overview');
  await user.click(await screen.findByRole('button', { name: 'Update values' }));
  await user.click(await screen.findByRole('button', { name: 'Save values' }));
  expect(screen.getByText('Enter at least one value.')).toBeVisible();
  await user.type(screen.getByLabelText(/Work pension/), '10500');
  await user.click(screen.getByRole('button', { name: 'Save values' }));
  expect(await screen.findByText('Values saved.')).toBeVisible();
  expect(state.accounts.get(pension)?.values.at(-1)?.amount).toBe(1_050_000);
  expect(state.accounts.get(isa)?.values).toHaveLength(1);
});

it('records a pension that moved to a new provider and empties the old one', async () => {
  const { state, add } = installFakeApi();
  const old = add({ ...PENSION, name: 'Old pension' });
  const next = add(PENSION);
  add({ ...PENSION, name: 'Bank', type: 'current' });
  const user = open(`/accounts/${next}`);
  await user.click(await screen.findByRole('link', { name: /Record a transfer/ }));
  await user.type(await screen.findByLabelText('Amount moved'), '10000');
  await user.click(screen.getByLabelText('From'));
  expect(screen.queryByRole('option', { name: /Bank/ })).toBeNull();
  await user.click(screen.getByRole('option', { name: /Old pension/ }));
  await user.click(screen.getByLabelText('Moved'));
  await user.click(screen.getByRole('option', { name: 'The whole account' }));
  await user.click(screen.getByRole('button', { name: 'Save transfer' }));
  expect(await screen.findByText(/From Old pension/)).toBeVisible();
  expect(state.accounts.get(old)).toMatchObject({ payments: [{ amount: -1_000_000 }] });
  expect(state.accounts.get(old)?.values.at(-1)?.amount).toBe(0);
});

describe('allowances', () => {
  it('shows what is left of each and keeps the bonus apart', async () => {
    const { add, pay } = installFakeApi();
    const lifetime = add(LIFETIME);
    pay(lifetime, { amount: 100_000 });
    pay(lifetime, { kind: 'government_bonus', amount: 25_000 });
    const user = open('/tax');
    await user.click(await screen.findByRole('link', { name: /All ISAs.*19,000\.00/ }));
    expect(await screen.findByRole('region', { name: NOW })).toHaveTextContent(
      /Left to pay in£.19,000\.00/,
    );
    await user.click(screen.getByRole('link', { name: 'Back' }));
    await user.click(await screen.findByRole('link', { name: /Lifetime ISA/ }));
    expect(await screen.findByText('Not a payment and not growth')).toBeVisible();
    expect(screen.getByRole('region', { name: NOW })).toHaveTextContent(
      /Left to pay in£.3,000\.00/,
    );
  });

  it('counts an earlier year once its total is given', async () => {
    const { state, add, pay } = installFakeApi();
    const id = add(PENSION);
    pay(id, { amount: 500_000, date: taxYearStart(thisYear - 1) });
    const user = open('/tax/pensions');
    const region = await screen.findByRole('region', { name: 'Unused from earlier years' });
    expect(region).toHaveTextContent(/Left in total.*£.60,000\.00/);
    await user.click(
      card('Unused from earlier years').getByRole('button', {
        name: new RegExp(taxYearName(thisYear - 1)),
      }),
    );
    expect(await screen.findByLabelText('Total paid in')).toHaveValue('5000.00');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() =>
      expect(state.taxYears.get(thisYear - 1)).toMatchObject({ pensionTotal: 500_000 }),
    );
    await vi.waitFor(() => expect(region).toHaveTextContent(/Left in total.*£.115,000\.00/));
  });

  it('asks for the amount of a lower limit', async () => {
    const { state, add } = installFakeApi();
    add(PENSION);
    const user = open('/tax/pensions');
    await user.click(await screen.findByRole('button', { name: /Your limit/ }));
    await user.click(await screen.findByLabelText('Limit'));
    await user.click(screen.getByRole('option', { name: 'Lower: high income' }));
    await user.type(screen.getByLabelText('Your lower limit'), '5');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText(/Enter £.10,000\.00 to/)).toBeVisible();
    await user.clear(screen.getByLabelText('Your lower limit'));
    await user.type(screen.getByLabelText('Your lower limit'), '30000');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() =>
      expect(state.taxYears.get(thisYear)).toEqual({
        pensionLimit: 'tapered',
        taperedLimit: 3_000_000,
        pensionTotal: null,
      }),
    );
  });
});

describe('interest', () => {
  const SAVINGS: NewAccount = { ...PENSION, name: 'Rainy day', type: 'savings' };

  it('adds interest to a savings account and keeps it out of its payments', async () => {
    const { state, add } = installFakeApi();
    const id = add(SAVINGS);
    const user = open(`/accounts/${id}`);
    await user.click(await screen.findByRole('button', { name: 'Add payment' }));
    await user.click(screen.getByLabelText('Kind'));
    await user.click(screen.getByRole('option', { name: 'Interest' }));
    await user.type(screen.getByLabelText('Amount'), '12.34');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() =>
      expect(state.accounts.get(id)?.payments).toMatchObject([{ kind: 'interest', amount: 1_234 }]),
    );
    await user.click(await screen.findByRole('radio', { name: 'Interest' }));
    expect(screen.getByText(/12\.34/)).toBeVisible();
    expect(screen.queryByRole('radio', { name: 'Payments' })).toBeNull();
  });

  it('has its own part of the history, beside the payments', async () => {
    const { add, pay } = installFakeApi();
    const id = add(SAVINGS);
    pay(id, { kind: 'interest', amount: 1_234 });
    pay(id, { kind: 'contribution', amount: 50_000 });
    const user = open(`/accounts/${id}`);
    expect(await screen.findByText(/500\.00/)).toBeVisible();
    expect(screen.queryByText(/12\.34/)).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Interest' }));
    expect(screen.getByText(/12\.34/)).toBeVisible();
    expect(screen.queryByText(/500\.00/)).toBeNull();
  });

  it('is not asked for in an ISA', async () => {
    const { add } = installFakeApi();
    const user = open(`/accounts/${add(LIFETIME)}`);
    await user.click(await screen.findByRole('button', { name: 'Add payment' }));
    await user.click(screen.getByLabelText('Kind'));
    expect(screen.getByRole('option', { name: 'Paid in' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Interest' })).toBeNull();
  });

  it('measures the year against the allowance of the tax band that is chosen', async () => {
    const { state, add, pay } = installFakeApi();
    pay(add(SAVINGS), { kind: 'interest', amount: 62_000 });
    pay(add(LIFETIME), { kind: 'interest', amount: 9_900 });
    const user = open('/tax');
    expect(
      await screen.findByRole('link', { name: /Interest.*620\.00 earned.*Not known/ }),
    ).toBeVisible();
    expect(screen.getByText('Choose your tax band to see it')).toBeVisible();

    await user.click(screen.getByLabelText('Your income tax band'));
    await user.click(screen.getByRole('option', { name: 'Basic rate' }));
    expect(await screen.findByRole('link', { name: /Interest.*380\.00/ })).toBeVisible();
    expect(screen.getByText('On dividends and gains')).toBeVisible();
    await user.click(screen.getByLabelText('Your income tax band'));
    await user.click(screen.getByRole('option', { name: 'Higher rate' }));
    expect(await screen.findByText(/120\.00 of interest may be taxed too/)).toBeVisible();
    await user.click(screen.getByRole('link', { name: /Interest/ }));
    expect(await screen.findByText(/120\.00 is above your allowance/)).toBeVisible();
    expect(screen.getByText('Interest earned')).toBeVisible();
    expect(state.taxBands.get(thisYear)).toBe('higher');
  });
});

describe('dividends and capital gains', () => {
  const GENERAL: NewAccount = { ...PENSION, name: 'Fund account', type: 'general' };
  const day = taxYearStart(thisYear);
  const FUND = crypto.randomUUID();
  const sale = (proceeds: number, cost: number, date = day) => ({
    date,
    quantity: '10',
    proceeds,
    cost,
  });
  const holding = (sales: ReturnType<typeof sale>[], unknown: SalesOfHolding['unknown'] = []) => ({
    instrumentId: FUND,
    name: 'Example World ETF',
    instrumentKind: 'etf' as const,
    sales,
    unknown,
  });
  const chooseBand = async (user: ReturnType<typeof open>, name: string) => {
    await user.click(await screen.findByLabelText('Your income tax band'));
    await user.click(screen.getByRole('option', { name }));
  };

  it('measures dividends outside ISAs against the allowance, with an estimate of the tax', async () => {
    const { state, add } = installFakeApi();
    const paid = { kind: 'dividend' as const, date: day };
    state.dividends = [
      { ...paid, accountId: add(GENERAL), amount: 70_000, payer: null },
      { ...paid, accountId: add(LIFETIME), amount: 9_900, payer: null },
    ];
    const user = open('/tax');
    await user.click(await screen.findByRole('link', { name: /Dividends/ }));
    const region = await screen.findByRole('region', { name: NOW });
    expect(region).toHaveTextContent(/Dividends received.*£.700\.00/);
    expect(region).toHaveTextContent(/may be taxed\.$/);
    await user.click(screen.getByRole('link', { name: 'Back' }));
    await chooseBand(user, 'Additional rate');
    expect(await screen.findByText(/78\.70/)).toBeVisible();
    await user.click(screen.getByRole('link', { name: /Dividends/ }));
    expect(await screen.findByText(/Estimated tax: £.78\.70, 39\.35% of £.200\.00/)).toBeVisible();
  });

  it('leads from the year shown to its gains and back', async () => {
    const { state } = installFakeApi();
    state.sales = [holding([sale(900_000, 400_000, taxYearStart(thisYear - 1))])];
    const user = open('/tax');
    await user.click(await screen.findByLabelText('Tax year'));
    await user.click(screen.getByRole('option', { name: taxYearName(thisYear - 1) }));
    await user.click(await screen.findByRole('link', { name: /Capital gains.*5,000\.00 of/ }));
    expect(await screen.findByRole('region', { name: /Sales/ })).toHaveTextContent(
      /10 sold for £.9,000\.00, cost £.4,000\.00/,
    );
    expect(screen.getByLabelText('Tax year')).toHaveTextContent(taxYearName(thisYear - 1));
    await user.click(screen.getByRole('link', { name: 'Back' }));
    expect(await screen.findByText('Estimated tax')).toBeVisible();
    expect(screen.getByLabelText('Tax year')).toHaveTextContent(taxYearName(thisYear - 1));
  });

  it('works out the tax and takes the losses that the person gives', async () => {
    const { state } = installFakeApi();
    state.sales = [
      holding(
        [sale(900_000, 400_000), sale(100_000, 140_000)],
        [{ side: 'sell', date: day, quantity: '3', total: 5_000 }],
      ),
    ];
    state.otherSellers = 1;
    const user = open('/holdings/gains');
    const tax = await screen.findByRole('region', { name: 'Tax' });
    expect(tax).toHaveTextContent(/Taxable gain£.1,600\.00/);
    expect(tax).toHaveTextContent(/Estimated tax.*Not known/);
    expect(screen.getByText(/gains before losses are above/)).toBeVisible();
    expect(screen.getByText(/1 account in another currency not counted/)).toBeVisible();
    expect(screen.getByText(/orders are missing/)).toBeVisible();
    await chooseBand(user, 'Basic rate');
    await vi.waitFor(() => expect(tax).toHaveTextContent(/18% of £.1,600\.00£.288\.00/));

    await user.click(screen.getByRole('button', { name: /Earlier losses/ }));
    await user.type(screen.getByLabelText('Unused losses'), '-5');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText(/Enter the loss without a minus/)).toBeVisible();
    await user.clear(screen.getByLabelText('Unused losses'));
    await user.type(screen.getByLabelText('Unused losses'), '2000');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(state.earlierLosses.get(thisYear)).toBe(200_000));
    await vi.waitFor(() => expect(tax).toHaveTextContent(/Taxable gain£.0\.00/));
    expect(tax).toHaveTextContent(/Losses left for later years£.400\.00/);

    await user.click(screen.getByRole('button', { name: /Earlier losses/ }));
    await user.clear(screen.getByLabelText('Unused losses'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(state.earlierLosses.has(thisYear)).toBe(false));
  });

  it('puts a finished year in the words of a tax return', async () => {
    const { state, add, pay } = installFakeApi();
    const last = taxYearStart(thisYear - 1);
    pay(add({ ...GENERAL, name: 'Rainy day', type: 'savings' }), {
      kind: 'interest',
      amount: 62_000,
      date: last,
    });
    const paid = { kind: 'dividend' as const, date: last, accountId: add(GENERAL) };
    const example = { kind: 'share' as const, isin: 'GB0000000001' };
    state.dividends = [
      { ...paid, amount: 70_000, payer: { name: 'Example Bank', ...example } },
      { ...paid, amount: 5_000, payer: { name: 'Example Foods', ...example } },
      { ...paid, amount: 1_100, payer: null },
    ];
    const coin = { ...holding([sale(50_000, 60_000, last)]), instrumentKind: 'crypto' as const };
    state.sales = [
      holding([sale(900_000, 400_000, last)]),
      coin,
      holding([], [{ side: 'sell', date: last, quantity: '3', total: 5_000 }]),
    ];
    state.otherSellers = 1;
    const user = open(`/tax?year=${thisYear - 1}`);
    await user.click(await screen.findByRole('link', { name: /Tax return figures/ }));

    expect(await screen.findByRole('region', { name: 'Interest' })).toHaveTextContent(
      /Untaxed UK interestRainy day£.620\.00/,
    );
    const dividends = screen.getByRole('region', { name: 'Dividends' });
    expect(dividends).toHaveTextContent(/UK companiesExample Bank and Example Foods£.750\.00/);
    expect(dividends).toHaveTextContent(/Dividends to place yourself£.11\.00/);
    expect(screen.getByRole('region', { name: 'Listed shares and securities' })).toHaveTextContent(
      /disposals1Disposal proceeds£.9,000\.00Allowable costs£.4,000\.00.*losses£.5,000\.00/,
    );
    expect(screen.getByRole('region', { name: 'Cryptoassets' })).toHaveTextContent(
      /Losses in the year£.100\.00/,
    );
    expect(screen.getByText(/Without 1 sale of unknown cost/)).toBeVisible();
    expect(screen.getByText(/Accounts in another currency are not counted/)).toBeVisible();
    expect(screen.queryByText(/can still change/)).toBeNull();

    await user.click(screen.getByRole('link', { name: /Each sale/ }));
    expect(await screen.findByRole('region', { name: /Sales/ })).toBeVisible();
    expect(screen.getByLabelText('Tax year')).toHaveTextContent(taxYearName(thisYear - 1));
  });

  it('gives noughts for a year with nothing in it, and says when it is not over', async () => {
    installFakeApi();
    open('/tax/return');
    expect(await screen.findByText(/can still change/)).toBeVisible();
    expect(screen.getByRole('region', { name: 'Dividends' })).toHaveTextContent(/£.0\.00/);
    expect(screen.getByRole('region', { name: 'Capital gains' })).toHaveTextContent(/Gains£.0\.00/);
  });

  it('says so when nothing was sold', async () => {
    const { state } = installFakeApi();
    state.gains.holdings = [
      {
        instrumentId: '00000000-0000-4000-8000-000000000001',
        name: 'Example',
        held: true,
        unrealised: 1,
        matched: true,
        years: [],
      },
    ];
    open('/holdings/gains');
    expect(await screen.findByText(/Nothing was sold outside ISAs/)).toBeVisible();
  });
});

it('says when a row of the tax page has nothing behind it', async () => {
  installFakeApi();
  open('/tax/lifetime');
  expect(await screen.findByText('There is no Lifetime ISA here.')).toBeVisible();
});

it('shows on the overview what is left for the kinds of account there are', async () => {
  const { add } = installFakeApi();
  add(LIFETIME);
  const user = open('/overview');
  const left = await screen.findByRole('region', { name: 'Left to pay in this tax year' });
  expect(within(left).queryByText('Pensions')).toBeNull();
  await user.click(within(left).getByRole('link', { name: /ISAs/ }));
  expect(await screen.findByRole('heading', { name: 'Tax' })).toBeVisible();
});
