import { taxYearOf } from '@finance/core';
import { today } from '../components/dates';
import { inBackground } from './background';
import { useLocation, useNavigate, useSearchParams } from './router';

/** The path of a screen about one tax year. The year that is running needs no query. */
export const shownYearPath = (path: string, year: number): string =>
  year === taxYearOf(today()) ? path : `${path}?year=${year}`;

/** The tax year in the address, so Back and the report keep it. Null: the one that is running. */
export function useShownYear(): [number | null, (year: number) => void] {
  const [search] = useSearchParams();
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  const year = search.get('year');
  return [
    year !== null && /^\d{4}$/.test(year) ? Number(year) : null,
    (next) => inBackground(navigate(shownYearPath(pathname, next), { replace: true, state })),
  ];
}
