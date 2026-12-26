import type { NewAccount } from '@finance/core';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { goTo } from '../src/api/leave';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { today } from '../src/components/dates';
import { installFakeApi, SSO_PAGE } from './fake-api';

vi.mock('../src/api/leave', () => ({ goTo: vi.fn() }));

const continueButton = () => screen.getByRole('button', { name: 'Continue with Sample SSO' });

const ISA: NewAccount = {
  name: 'Sample ISA',
  institution: 'trading212',
  type: 'isa_stocks',
  currency: 'GBP',
  value: { date: '2026-01-05', amount: 1_234_567 },
};

function open(path = '/') {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
  return userEvent.setup();
}

beforeEach(() => {
  queryClient.clear();
  window.sessionStorage.clear();
  vi.mocked(goTo).mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe('signing in', () => {
  it('goes to the provider by itself, once', async () => {
    const { state } = installFakeApi({ signedIn: false });
    open('/holdings?year=2026');
    await vi.waitFor(() => expect(goTo).toHaveBeenCalledWith(SSO_PAGE));
    expect(state.signInFrom).toBe('/holdings?year=2026');

    // Back without a session: no second trip.
    cleanup();
    open('/holdings');
    await vi.waitFor(() => expect(continueButton()).toBeEnabled());
    expect(goTo).toHaveBeenCalledTimes(1);
  });

  it('may go by itself again after it was signed in', async () => {
    const { state } = installFakeApi({ signedIn: false });
    open('/more');
    await vi.waitFor(() => expect(goTo).toHaveBeenCalledTimes(1));
    cleanup();
    queryClient.clear();
    state.signedIn = true;
    open('/more');
    await screen.findByRole('heading', { name: 'More' });
    cleanup();
    queryClient.clear();
    state.signedIn = false;
    open('/more');
    await vi.waitFor(() => expect(goTo).toHaveBeenCalledTimes(2));
  });

  it('goes to the provider when the session ends while a page is open', async () => {
    const { state } = installFakeApi();
    open('/more');
    await screen.findByRole('heading', { name: 'More' });
    state.signedIn = false;
    await queryClient.invalidateQueries();
    await vi.waitFor(() => expect(goTo).toHaveBeenCalledTimes(1));
    expect(state.signInFrom).toBe('/more');
  });

  it('waits for the button when nothing can be remembered', async () => {
    installFakeApi({ signedIn: false });
    const blocked = vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new Error('blocked');
    });
    open('/');
    expect(await screen.findByRole('button', { name: 'Continue with Sample SSO' })).toBeEnabled();
    expect(goTo).not.toHaveBeenCalled();
    blocked.mockRestore();
  });

  it('goes to the provider, and says which page to come back to', async () => {
    const { state } = installFakeApi({ signedIn: false });
    const user = open('/holdings?sign-in=cancelled&year=2026');
    expect(await screen.findByText(/The sign-in at Sample SSO was stopped/)).toBeVisible();
    state.offline = true;
    await user.click(continueButton());
    expect(await screen.findByText(/server cannot be reached/)).toBeVisible();

    state.offline = false;
    await user.click(continueButton());
    await vi.waitFor(() => expect(goTo).toHaveBeenCalledWith(SSO_PAGE));
    expect(state.signInFrom).toBe('/holdings?year=2026');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows no reason that it does not know', async () => {
    installFakeApi({ signedIn: false });
    open('/?sign-in=<b>rubbish</b>');
    expect(await screen.findByRole('button', { name: 'Continue with Sample SSO' })).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

it('saves everything as one file, and says when it cannot', async () => {
  const { state } = installFakeApi();
  const saved: string[] = [];
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL() {} }),
  );
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push(this.download);
  });
  const user = open('/more');
  await user.click(await screen.findByRole('button', { name: /Export all data/ }));
  await vi.waitFor(() => expect(saved).toEqual([`finance-${today()}.zip`]));

  state.offline = true;
  await user.click(await screen.findByRole('button', { name: /Export all data/ }));
  expect(await screen.findByText(/The server cannot be reached/)).toBeVisible();
  expect(saved).toHaveLength(1);
  click.mockRestore();
});

describe('before the first account', () => {
  it.each(['/overview', '/overview/growth', '/overview/values/new', '/accounts', '/more/paid'])(
    'offers both ways to start on %s',
    async (path) => {
      installFakeApi();
      open(path);
      expect(await screen.findByText('No accounts yet')).toBeVisible();
      expect(screen.getByRole('link', { name: 'Add account' })).toHaveAttribute(
        'href',
        '/accounts/new',
      );
      expect(screen.getByRole('link', { name: 'Connect a provider' })).toHaveAttribute(
        'href',
        '/more/connections/new',
      );
    },
  );
});

it('shows that it is loading while the session is read', () => {
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
  open('/overview');
  expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
});

/** Picks typing over importing, on the form for a new account. */
async function typeValueIn(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('combobox', { name: 'Value' }));
  await user.click(screen.getByRole('option', { name: 'Type it in' }));
}
/** The amount, not the row that says where the value comes from. */
const amount = () => screen.getByRole('textbox', { name: 'Value' });

describe('accounts', () => {
  it('adds an account by hand and shows it in the list', async () => {
    const { state } = installFakeApi();
    const user = open();
    await user.click(await screen.findByRole('link', { name: /Add account/ }));
    await typeValueIn(user);

    await user.click(await screen.findByRole('button', { name: 'Add account' }));
    expect(state.accounts.size).toBe(0);
    await user.type(amount(), '1500.5');
    await user.type(screen.getByLabelText('Name'), 'My ISA');
    await user.click(screen.getByRole('button', { name: 'Add account' }));

    expect(await screen.findByRole('heading', { name: 'My ISA' })).toBeVisible();
    const [stored] = state.accounts.values();
    expect(stored).toMatchObject({
      account: { name: 'My ISA', currency: 'GBP' },
      values: [{ amount: 150_050 }],
    });
    await user.click(screen.getByRole('link', { name: 'Accounts' }));
    expect(await screen.findByRole('link', { name: /My ISA/ })).toHaveTextContent('1,500.50');
  });

  it('takes a sum as the value and saves its total', async () => {
    const { state } = installFakeApi();
    const user = open('/accounts/new');
    await typeValueIn(user);
    await user.type(amount(), '12.50+8');
    expect(screen.getByText(/^= £.?20\.50$/)).toBeVisible();
    await user.type(screen.getByLabelText('Name'), 'My ISA');
    expect(amount()).toHaveValue('20.50');
    await user.click(screen.getByRole('button', { name: 'Add account' }));
    await screen.findByRole('heading', { name: 'My ISA' });
    expect([...state.accounts.values()][0]).toMatchObject({ values: [{ amount: 2050 }] });
  });

  it('shows what share of the total each account and group is', async () => {
    const { add } = installFakeApi();
    add({ ...ISA, name: 'First ISA', value: { date: '2026-01-05', amount: 50_000 } });
    add({ ...ISA, name: 'Second ISA', value: { date: '2026-01-05', amount: 25_000 } });
    add({ ...ISA, name: 'Pot', type: 'savings', value: { date: '2026-01-05', amount: 25_000 } });
    add({
      ...ISA,
      name: 'Overdrawn',
      type: 'current',
      value: { date: '2026-01-05', amount: -900 },
    });
    const user = open();
    const legend = await screen.findByRole('list', { name: 'Share of the total' });
    const items = within(legend).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual(['ISAs 75%', 'Cash 25%']);
    await user.click(screen.getByRole('link', { name: 'Accounts' }));
    expect(await screen.findByRole('link', { name: /First ISA/ })).toHaveTextContent('50% ·');
    expect(screen.getByRole('link', { name: /Overdrawn/ })).not.toHaveTextContent('%');
  });

  it('updates, corrects and removes a value', async () => {
    const { state, add } = installFakeApi();
    const id = add(ISA);
    const user = open(`/accounts/${id}`);
    const values = () => state.accounts.get(id)?.values ?? [];

    await user.click(await screen.findByRole('button', { name: 'Update value' }));
    await user.type(within(screen.getByRole('dialog')).getByLabelText('Value'), '13000');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(values()).toHaveLength(2));
    expect(values()[1]?.amount).toBe(1_300_000);

    await user.click(await screen.findByRole('button', { name: /5 Jan/ }));
    await user.click(screen.getByRole('button', { name: 'Remove this value' }));
    await vi.waitFor(() => expect(values()).toHaveLength(1));
  });

  it('deletes an account only after a second yes', async () => {
    const { state, add } = installFakeApi();
    const user = open(`/accounts/${add(ISA)}/edit`);
    await user.click(await screen.findByRole('button', { name: 'Delete account' }));
    expect(state.accounts.size).toBe(1);
    const sheet = await screen.findByRole('alertdialog');
    await user.click(within(sheet).getByRole('button', { name: 'Delete account' }));
    expect(await screen.findByText('Sample ISA was deleted.')).toBeVisible();
    expect(state.accounts.size).toBe(0);
  });

  it('keeps the form and says why when the server cannot be reached', async () => {
    const { state } = installFakeApi();
    const user = open('/accounts/new');
    await typeValueIn(user);
    await user.type(amount(), '10');
    await user.type(screen.getByLabelText('Name'), 'My ISA');
    state.offline = true;
    await user.click(screen.getByRole('button', { name: 'Add account' }));
    expect(await screen.findByText(/server cannot be reached/)).toBeVisible();
    expect(screen.getByLabelText('Name')).toHaveValue('My ISA');
  });
});

it('draws no signed-in screen before it knows who is there', async () => {
  installFakeApi({ signedIn: false });
  open('/more');
  expect(screen.queryByRole('heading', { name: 'More' })).toBeNull();
  expect(await screen.findByRole('button', { name: 'Continue with Sample SSO' })).toBeVisible();
});
