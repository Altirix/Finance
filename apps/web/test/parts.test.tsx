import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../src/app/ErrorBoundary';
import { recordEntry, resetTrail, upTarget } from '../src/app/up';
import { Dropdown } from '../src/components/Dropdown';
import { startTheme, toggleTheme } from '../src/features/theme/theme';
import { dayError, readAmount } from '../src/screens/amount-text';

describe('Dropdown', () => {
  const FRUIT = ['apple', 'pear', 'plum'] as const;
  function Fruit() {
    const [value, setValue] = useState<(typeof FRUIT)[number]>('apple');
    return (
      <>
        <Dropdown
          id="fruit"
          className=""
          label="Fruit"
          value={value}
          options={FRUIT}
          name={(option) => option.toUpperCase()}
          optionDisabled={(option) => option === 'pear'}
          onChange={setValue}
        />
        <p>Outside</p>
      </>
    );
  }

  it('is worked with the keyboard, and skips what cannot be picked', async () => {
    render(<Fruit />);
    const user = userEvent.setup();
    const trigger = screen.getByRole('combobox', { name: 'Fruit' });
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('option', { name: /APPLE/ })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('option', { name: 'PLUM' })).toHaveFocus();
    await user.keyboard('{Home}{End}{Enter}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger).toHaveTextContent('PLUM');
    expect(trigger).toHaveFocus();
  });

  it('closes with Escape or a tap outside, and changes nothing', async () => {
    render(<Fruit />);
    const user = userEvent.setup();
    const trigger = screen.getByRole('combobox', { name: 'Fruit' });
    await user.click(trigger);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.click(trigger);
    await user.click(screen.getByRole('option', { name: 'PEAR' }));
    expect(screen.getByRole('listbox')).toBeVisible();
    await user.click(screen.getByText('Outside'));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger).toHaveTextContent('APPLE');
  });
});

describe('the theme', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => delete document.documentElement.dataset.theme);

  it('follows the system until one is picked, then keeps the pick', () => {
    startTheme();
    expect(document.documentElement.dataset.theme).toBe('light');
    toggleTheme();
    expect(document.documentElement.dataset.theme).toBe('dark');
    delete document.documentElement.dataset.theme;
    startTheme();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});

describe('typed amounts and days', () => {
  it.each([
    ['', 'Enter an amount'],
    ['12a', 'Enter an amount such as 1250.50'],
    ['1.005', 'Use no more than two decimal places'],
    ['99999999999999', 'That amount is too large'],
  ])('says what is wrong with %j', (text, error) => {
    expect(readAmount(text, 'GBP')).toEqual({ amount: null, error });
  });

  it('reads an amount in minor units', () => {
    expect(readAmount('1250.5', 'GBP')).toEqual({ amount: 125_050, error: null });
  });

  it('refuses no day and a day to come', () => {
    expect(dayError('', '2026-12-21')).toBe('Enter a date');
    expect(dayError('2026-12-22', '2026-12-21')).toBe('The date is in the future');
    expect(dayError('2026-12-21', '2026-12-21')).toBeNull();
  });
});

describe('Back', () => {
  beforeEach(resetTrail);

  it('pops when the parent is right below, and replaces when it is not', () => {
    recordEntry('a', '/accounts', 'PUSH');
    recordEntry('b', '/accounts/1', 'PUSH');
    expect(upTarget(null, '/accounts')).toEqual({ to: '/accounts', state: null, pop: true });
    expect(upTarget(null, '/more').pop).toBe(false);
    recordEntry('a', '/accounts', 'POP');
    expect(upTarget(null, '/accounts').pop).toBe(false);
  });

  it('goes to where a link came from, inside the app only', () => {
    const from = (path: string) => upTarget({ from: path, fromState: null }, '/accounts').to;
    expect(from('/more')).toBe('/more');
    expect(from('//evil.example')).toBe('/accounts');
    expect(from('https://evil.example')).toBe('/accounts');
  });
});

it('shows a way out when a screen cannot be drawn', () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const Broken = () => {
    throw new Error('broken');
  };
  render(
    <ErrorBoundary>
      <Broken />
    </ErrorBoundary>,
  );
  expect(screen.getByRole('button', { name: 'Reload' })).toBeVisible();
  quiet.mockRestore();
});
