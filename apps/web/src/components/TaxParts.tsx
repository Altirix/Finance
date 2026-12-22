import {
  ALLOWANCE_CURRENCY,
  SAVINGS_ALLOWANCE,
  TAX_BANDS,
  type AllowanceAnswer,
  type TaxBand,
} from '@finance/core';
import type { ReactNode } from 'react';
import { api, problemText } from '../api/client';
import { accountsChanged } from '../api/queries';
import { Row } from './Card';
import type { MeterProps } from './Meter';
import { formatAmount } from './money';
import { FieldError, Notice } from './Notice';
import { Picker } from './Picker';
import { useTask } from './useTask';
import { plural } from './words';

/* What the screens about tax and allowances share. */

/** These rules are in pounds only. */
export const pounds = (amount: number) => formatAmount(amount, ALLOWANCE_CURRENCY);

const BAND_NAMES: Record<TaxBand | 'unknown', string> = {
  unknown: 'Choose tax band',
  basic: 'Basic rate',
  higher: 'Higher rate',
  additional: 'Additional rate',
};

/** What the band sets, for the small print. */
export const TAX_BAND_TEXT = `Your income tax band sets your tax rates and your tax-free interest: ${pounds(SAVINGS_ALLOWANCE.basic)} at the basic rate, ${pounds(SAVINGS_ALLOWANCE.higher)} at the higher rate and none above it.`;

/** Picks the person's tax band in a year. Goes in `Pickers`. Give it the year as its key, so a problem does not outlive it. */
export function TaxBandPicker({ year, band }: { year: number; band: TaxBand | null }) {
  const task = useTask(problemText);
  return (
    <>
      <Picker
        id="tax-band"
        label="Your income tax band"
        value={band ?? 'unknown'}
        options={['unknown', ...TAX_BANDS]}
        name={(b) => BAND_NAMES[b]}
        disabled={task.busy}
        onChange={(b) =>
          task.run(async () => {
            await api.setTaxBand(year, { band: b === 'unknown' ? null : b });
            await accountsChanged();
          })
        }
      />
      <FieldError>{task.problem}</FieldError>
    </>
  );
}

interface LimitRowProps extends Pick<MeterProps, 'limit' | 'used'> {
  label: string;
  to: string;
  left: number;
  group: 'isas' | 'pensions' | 'cash' | 'investments';
}

/** What is left of one limit, with the part that is used as a bar. */
export function LimitRow({ label, to, limit, used, left, group }: LimitRowProps) {
  return (
    <Row
      to={to}
      label={label}
      sub={`${pounds(used)} of ${pounds(limit)} used`}
      value={pounds(left)}
      meter={{ limit, used, color: `var(--color-group-${group})` }}
    />
  );
}

type Tax = AllowanceAnswer['dividends']['tax'];

/** "24% of £ 260.00" for each rate that applies. */
export const taxPartsText = (tax: NonNullable<Tax>): string =>
  tax.parts.map((p) => `${p.rate / 100}% of ${pounds(p.taxable)}`).join(' and ');

/** What the tax would be, or what is needed to tell. */
export function TaxText({ tax }: { tax: Tax }) {
  return tax === null
    ? 'Choose your tax band to see an estimate of the tax.'
    : `Estimated tax: ${pounds(tax.amount)}, ${taxPartsText(tax)}.`;
}

/** Says that accounts in another currency are left out, and what that means. */
export function OtherCurrency({ count, children }: { count: number; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <Notice>
      {plural(count, 'account')} in another currency not counted, {children}.
    </Notice>
  );
}
