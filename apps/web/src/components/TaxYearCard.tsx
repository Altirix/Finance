import { taxYearEnd, taxYearName, taxYearStart } from '@finance/core';
import type { ReactNode } from 'react';
import { Card, Rows, SelectRow } from './Card';
import { dayText } from './dates';

/** "6 Apr 2026 to 5 Apr 2027" */
export const taxYearDays = (year: number): string =>
  `${dayText(taxYearStart(year))} to ${dayText(taxYearEnd(year))}`;

interface TaxYearCardProps {
  year: number;
  years: readonly number[];
  /** The line under "Year": its first and last day by default. */
  sub?: string;
  onChange: (year: number) => void;
  /** More rows about that year. */
  children?: ReactNode;
}

/** Picks the tax year that a screen shows. */
export function TaxYearCard({ year, years, sub, onChange, children }: TaxYearCardProps) {
  return (
    <Card id="tax-year" title="Tax year">
      <Rows>
        <SelectRow
          id="year"
          label="Year"
          sub={sub ?? taxYearDays(year)}
          value={String(year)}
          options={years.map(String)}
          name={(y) => taxYearName(Number(y))}
          onChange={(y) => onChange(Number(y))}
        />
        {children}
      </Rows>
    </Card>
  );
}
