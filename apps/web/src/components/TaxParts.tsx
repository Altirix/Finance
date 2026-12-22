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
import { SelectRow } from './Card';
import { formatAmount } from './money';
import { MoneyRow } from './MoneyRow';
import { FieldError, Notice } from './Notice';
import { useTask } from './useTask';
import { plural } from './words';

/* What the screens about tax and allowances share. */

export const pounds = (amount: number) => formatAmount(amount, ALLOWANCE_CURRENCY);

/** These rules are in pounds only. */
export const PoundsRow = (props: { label: string; sub?: string; amount: number }) => (
  <MoneyRow {...props} currency={ALLOWANCE_CURRENCY} />
);

const BAND_NAMES: Record<TaxBand | 'unknown', string> = {
  unknown: 'Choose',
  basic: 'Basic rate',
  higher: 'Higher rate',
  additional: 'Additional rate',
};

/** The person's tax band in a year. Give it the year as its key, so a problem does not outlive it. */
export function TaxBandRow({ year, band }: { year: number; band: TaxBand | null }) {
  const task = useTask(problemText);
  return (
    <>
      <SelectRow
        id="tax-band"
        label="Your income tax band"
        sub={
          band === null
            ? `Sets your tax rates and tax-free interest: ${pounds(SAVINGS_ALLOWANCE.basic)}, ${pounds(SAVINGS_ALLOWANCE.higher)} or none`
            : undefined
        }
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
      {task.problem === null ? null : (
        <li>
          <FieldError>{task.problem}</FieldError>
        </li>
      )}
    </>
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
