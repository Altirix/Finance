import { cloneElement, useSyncExternalStore, type ReactElement } from 'react';

/*
 * Whether amounts show as dots. The eye beside a big amount turns it on and off, and it stays that
 * way on this device. "Hide amounts when Finance opens" (under More) hides them again each time the app opens, or
 * comes back after a while. `money.ts` asks `amountsHidden` for every figure it writes.
 */
const NOW_KEY = 'finance:amounts';
const FIRST_KEY = 'finance:amounts-first';
const HIDDEN = 'hidden';

/** Long enough to copy figures into another tab without the dots coming back. */
const AWAY_MS = 5 * 60_000;

let hidden = false;
let hiddenFirst = false;
let leftAt: number | null = null;
const listeners = new Set<() => void>();

function isKept(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === HIDDEN;
  } catch {
    // Storage may be blocked: show them.
    return false;
  }
}

function keep(key: string, on: boolean): void {
  try {
    if (on) window.localStorage.setItem(key, HIDDEN);
    else window.localStorage.removeItem(key);
  } catch {
    // Not kept, but still applied for this visit.
  }
}

function hide(on: boolean): void {
  hidden = on;
  keep(NOW_KEY, on);
  for (const listener of listeners) listener();
}

function onVisibility(): void {
  if (document.visibilityState === 'hidden') {
    leftAt = Date.now();
    return;
  }
  const away = leftAt === null ? 0 : Date.now() - leftAt;
  leftAt = null;
  if (hiddenFirst && away >= AWAY_MS) hide(true);
}

/** Call once, before the first render. */
export function startAmounts(): void {
  hiddenFirst = isKept(FIRST_KEY);
  hide(hiddenFirst || isKept(NOW_KEY));
  document.addEventListener('visibilitychange', onVisibility);
}

export const amountsHidden = (): boolean => hidden;

export const toggleAmounts = (): void => hide(!hidden);

/** The choice for each opening counts from now on, so the amounts follow it at once. */
export function toggleHiddenFirst(): void {
  hiddenFirst = !hiddenFirst;
  keep(FIRST_KEY, hiddenFirst);
  hide(hiddenFirst);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useAmountsHidden = (): boolean => useSyncExternalStore(subscribe, amountsHidden);
export const useHiddenFirst = (): boolean => useSyncExternalStore(subscribe, () => hiddenFirst);

/**
 * Draws a screen again when amounts are hidden or shown. A screen writes them as text, all over, and
 * React skips an element that is the same object as before: the copy makes it look again. What is
 * typed or open on the screen stays.
 */
export function WithAmounts({ children }: { children: ReactElement }) {
  useAmountsHidden();
  return cloneElement(children);
}
