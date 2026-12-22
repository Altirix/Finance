import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  comparisonPage,
  DESIGN,
  driftProblem,
  mapProblems,
  pathOf,
  readFixture,
  readMap,
} from './map.ts';

const map = readMap();
const table = readFileSync(new URL('../../apps/web/src/app/routes.tsx', import.meta.url), 'utf8');
const routes = [...table.matchAll(/path: '([^']+)'/g)].map((m) => m[1] ?? '');

describe('the design boards', () => {
  it('cover every screen of the app, each with its pictures', () => {
    expect(routes.length).toBeGreaterThan(5);
    expect(mapProblems(map, routes)).toEqual([]);
  });

  it('are shown beside the app on a page that is up to date', () => {
    // Else run `pnpm design:compare`.
    expect(readFileSync(`${DESIGN}README.md`, 'utf8')).toBe(comparisonPage(map));
  });

  it('name only accounts and holdings that the fixture has', () => {
    const fixture = readFixture();
    for (const screen of map.screens) expect(pathOf(screen, fixture)).not.toMatch(/[{}]/);
  });
});

it('reports a route with no board', () => {
  expect(mapProblems(map, ['/accounts/:accountId', '/budgets'])).toEqual([
    '/budgets has no board: add it to docs/design/screens.json',
  ]);
});

it('accepts more drift only where a reason is given', () => {
  const drift = { allowed: 0.5, accepted: { 'more.phone.dark': { max: 3, why: 'An example.' } } };
  expect(driftProblem('more.phone.dark', 2.9, { ...map, drift })).toBeNull();
  expect(driftProblem('more.phone.light', 2.9, { ...map, drift })).toContain('2.9%');
});
