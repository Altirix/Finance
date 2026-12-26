import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { queryClient } from '../src/api/queries';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { amountsHidden, startAmounts, toggleAmounts } from '../src/components/hidden-amounts';
import {
  formatAmount,
  formatChange,
  formatPercent,
  formatQuantity,
  formatRough,
  formatShort,
} from '../src/components/money';
import { installFakeApi } from './fake-api';

function start(path: string) {
  const id = installFakeApi().add({
    name: 'Old pension',
    institution: 'mercer',
    type: 'pension_workplace',
    currency: 'GBP',
    value: { date: '2026-01-05', amount: 1_234_567 },
  });
  render(
    <App router={createMemoryRouter(routes, { initialEntries: [path.replace(':id', id)] })} />,
  );
  return userEvent.setup();
}

let visibility: DocumentVisibilityState = 'visible';
/** The owner leaves the app for some minutes, then comes back. */
function away(minutes: number) {
  const left = Date.now();
  const clock = vi.spyOn(Date, 'now');
  act(() => {
    for (const [state, at] of [
      ['hidden', left],
      ['visible', left + minutes * 60_000],
    ] as const) {
      visibility = state;
      clock.mockReturnValue(at);
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
  clock.mockRestore();
}

beforeEach(() => {
  queryClient.clear();
  window.localStorage.clear();
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  startAmounts();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('writes dots for the digits, whatever their number, and keeps signs and percentages', () => {
  toggleAmounts();
  expect(formatAmount(-123_456, 'GBP')).toBe('−£\u202f••••');
  expect(formatChange(5, 'GBP')).toBe('+£\u202f••••');
  expect(formatRough(123_456, 'USD')).toBe('$\u202f••••');
  expect(formatShort(123_456, 'GBP')).toBe('£••••');
  expect(formatQuantity('12.5')).toBe('••••');
  expect(formatPercent(0.05)).toBe('+5.0%');
});

it('hides every amount with the eye, on the next screens and the next visit too', async () => {
  const user = start('/overview');
  expect((await screen.findAllByText(/12,345\.67/)).length).toBeGreaterThan(0);
  await user.click(screen.getByRole('button', { name: 'Hide amounts' }));
  expect(document.body).not.toHaveTextContent('12,345');
  expect(screen.getAllByText(/••••/).length).toBeGreaterThan(0);

  await user.click(screen.getByRole('link', { name: 'Accounts' }));
  expect(await screen.findByRole('link', { name: /Old pension.*••••/ })).toBeVisible();
  act(startAmounts);
  expect(amountsHidden()).toBe(true);

  await user.click(screen.getByRole('link', { name: /Old pension/ }));
  await user.click(await screen.findByRole('button', { name: 'Show amounts' }));
  expect((await screen.findAllByText(/12,345\.67/)).length).toBeGreaterThan(0);
  act(startAmounts);
  expect(amountsHidden()).toBe(false);
});

it('hides them at each opening once that is chosen under More', async () => {
  const user = start('/more');
  await user.click(await screen.findByRole('button', { name: /Hide amounts when Finance opens/ }));
  expect(amountsHidden()).toBe(true);
  act(toggleAmounts);
  expect(amountsHidden()).toBe(false);
  act(startAmounts);
  expect(amountsHidden()).toBe(true);

  await user.click(screen.getByRole('button', { name: /Show amounts when Finance opens/ }));
  act(startAmounts);
  expect(amountsHidden()).toBe(false);
});

it('hides them again after a while away, only when that is chosen', async () => {
  const user = start('/more');
  away(60);
  expect(amountsHidden()).toBe(false);
  await user.click(await screen.findByRole('button', { name: /Hide amounts when Finance opens/ }));
  act(toggleAmounts);
  away(2);
  expect(amountsHidden()).toBe(false);
  away(6);
  expect(amountsHidden()).toBe(true);
});

it('keeps what is typed in a form while amounts turn to dots', async () => {
  const user = start('/accounts/:id/edit');
  const name = await screen.findByRole('textbox', { name: /name/i });
  await user.clear(name);
  await user.type(name, 'Rainy day');
  act(toggleAmounts);
  expect(name).toBeInTheDocument();
  expect(name).toHaveValue('Rainy day');
});

it('still works for this visit when storage is blocked', () => {
  for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new Error('Blocked');
    });
  }
  startAmounts();
  expect(amountsHidden()).toBe(false);
  toggleAmounts();
  expect(amountsHidden()).toBe(true);
  toggleAmounts();
  expect(amountsHidden()).toBe(false);
});
