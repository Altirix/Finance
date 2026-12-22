import { taxYearEnd, taxYearName, taxYearStart } from '@finance/core';
import { dayText } from './dates';
import { Picker } from './Picker';

/** "6 Apr 2026 to 5 Apr 2027" */
export const taxYearDays = (year: number): string =>
  `${dayText(taxYearStart(year))} to ${dayText(taxYearEnd(year))}`;

interface TaxYearPickerProps {
  year: number;
  years: readonly number[];
  onChange: (year: number) => void;
}

/** Picks the tax year that a screen shows. Goes in `Pickers`. */
export function TaxYearPicker({ year, years, onChange }: TaxYearPickerProps) {
  return (
    <Picker
      id="year"
      label="Tax year"
      value={String(year)}
      options={years.map(String)}
      name={(y) => taxYearName(Number(y))}
      onChange={(y) => onChange(Number(y))}
    />
  );
}
