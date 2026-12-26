import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api/client';
import { ErrorBoundary } from '../src/app/ErrorBoundary';
import { recordEntry, resetTrail, upTarget } from '../src/app/up';
import { Dropdown } from '../src/components/Dropdown';
import { LinkedText } from '../src/components/LinkedText';
import { Loaded } from '../src/components/Loaded';
import { LongRows } from '../src/components/LongRows';
import { listNames, plural } from '../src/components/words';
import { startTheme, toggleTheme } from '../src/features/theme/theme';
import { dayError, readAmount } from '../src/screens/amount-text';

describe('LinkedText', () => {
  const links = () =>
    screen.queryAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')]);

  it('makes each address a link that opens in a new tab, without the punctuation', () => {
    const text = 'Sign in at keys.example.org, and open example.co.uk/your-account/api-keys.';
    const { container } = render(<LinkedText>{text}</LinkedText>);
    expect(container).toHaveTextContent(text);
    expect(links()).toEqual([
      ['keys.example.org', 'https://keys.example.org'],
      ['example.co.uk/your-account/api-keys', 'https://example.co.uk/your-account/api-keys'],
    ]);
    for (const link of screen.getAllByRole('link')) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noreferrer');
    }
  });

  it.each([
    'Sign in to the Crypto.com Exchange.',
    'Tick only account:read, which starts with organizations/.',
    'Write to someone@example.org.',
  ])('leaves other text alone: %s', (text) => {
    const { container } = render(<LinkedText>{text}</LinkedText>);
    expect(container).toHaveTextContent(text);
    expect(links()).toEqual([]);
  });
});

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

  it('colours the status bar by the pick, not by the system', () => {
    document.head.innerHTML = `
      <meta name="theme-color" content="#ffffff" data-for="light" />
      <meta name="theme-color" content="#000000" data-for="dark" />`;
    const inUse = () =>
      [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')]
        .filter((meta) => meta.media === 'all')
        .map((meta) => meta.content);
    startTheme();
    expect(inUse()).toEqual(['#ffffff']);
    toggleTheme();
    expect(inUse()).toEqual(['#000000']);
    document.head.innerHTML = '';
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

describe('LongRows', () => {
  const list = (count: number) => (
    <LongRows items={Array.from({ length: count }, (_, i) => i)} limit={3}>
      {(item) => <li key={item}>Item {item}</li>}
    </LongRows>
  );

  it('shows the first rows until all are asked for', async () => {
    render(list(5));
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    await userEvent.click(screen.getByRole('button', { name: 'Show all 5' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('has no button when every row fits, and draws nothing without rows', () => {
    const { rerender, container } = render(list(3));
    expect(screen.queryByRole('button')).toBeNull();
    rerender(list(0));
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Loaded', () => {
  const refetch = vi.fn();
  const none = { data: undefined, isError: false, error: null, refetch };
  const show = (query: Parameters<typeof Loaded<string>>[0]['query']) => (
    <Loaded query={query}>{(text) => <p>{text}</p>}</Loaded>
  );

  it('goes from loading to the data, and keeps the data when a later read fails', () => {
    const { rerender } = render(show(none));
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    rerender(show({ ...none, data: 'Here' }));
    expect(screen.getByText('Here')).toBeInTheDocument();
    rerender(show({ ...none, data: 'Here', isError: true, error: new Error('no') }));
    expect(screen.getByText('Here')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says what went wrong, and tries again', async () => {
    render(show({ ...none, isError: true, error: new Error('no') }));
    expect(screen.getByRole('alert')).not.toBeEmptyDOMElement();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it('offers no second try for what is gone', () => {
    render(show({ ...none, isError: true, error: new ApiError('not_found') }));
    expect(screen.getByRole('alert')).toHaveTextContent('This no longer exists.');
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('words', () => {
  it('counts and lists', () => {
    expect([plural(1, 'account'), plural(1200, 'account')]).toEqual([
      '1 account',
      '1,200 accounts',
    ]);
    expect(plural(2, 'entry', 'entries')).toBe('2 entries');
    expect(listNames(['A', 'B', 'C'])).toBe('A, B and C');
  });
});
