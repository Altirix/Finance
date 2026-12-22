import {
  ALLOWANCE_CURRENCY,
  SAVINGS_ALLOWANCE,
  TAX_BANDS,
  taxYearOf,
  type AllowanceAnswer,
  type TaxBand,
} from '@finance/core';
import type { ReactNode } from 'react';
import { api, problemText } from '../api/client';
import { accountsChanged } from '../api/queries';
import { inBackground } from '../app/background';
import { useLocation, useNavigate, useSearchParams } from '../app/router';
import { Card, LinkRow, Rows, SelectRow } from '../components/Card';
import { today } from '../components/dates';
import { Meter } from '../components/Meter';
import { formatAmount } from '../components/money';
import { MoneyRow } from '../components/MoneyRow';
import { FieldError, Notice } from '../components/Notice';
import { useTask } from '../components/useTask';
import { plural } from '../components/words';

/* The parts that the allowances and the capital gains report share. */

export const pounds = (amount: number) => formatAmount(amount, ALLOWANCE_CURRENCY);

/** These rules are in pounds only. */
export const PoundsRow = (props: { label: string; sub?: string; amount: number }) => (
  <MoneyRow {...props} currency={ALLOWANCE_CURRENCY} />
);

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

const BAND_NAMES: Record<TaxBand | 'unknown', string> = {
  unknown: 'Choose',
  basic: 'Basic rate',
  higher: 'Higher rate',
  additional: 'Additional rate',
};

/** The person's tax band in a year. Give it the year as its key, so a problem does not outlive it. */
export function BandRow({ year, band }: { year: number; band: TaxBand | null }) {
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

type Allowance = AllowanceAnswer['dividends']['allowance'];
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

interface IncomeCardProps {
  id: string;
  title: string;
  /** The word for it inside a sentence. */
  kind: 'interest' | 'dividends';
  earned: string;
  income: Pick<AllowanceAnswer['dividends'], 'total' | 'accounts' | 'notCounted'> & {
    /** Null: not known without the tax band. */
    allowance: Allowance | null;
  };
  /** Null when no estimate is made. */
  tax: Tax;
  /** What counts, under the card. */
  children: ReactNode;
}

/** What accounts paid out in a year, against what is free of tax. */
export function IncomeCard({ id, title, kind, earned, income, tax, children }: IncomeCardProps) {
  const { total, allowance, accounts, notCounted } = income;
  return (
    <>
      <Card id={id} title={title}>
        {allowance === null ? null : <Meter {...allowance} color="var(--color-group-cash)" />}
        <Rows>
          {allowance === null ? null : (
            <PoundsRow label={`Tax-free ${kind} left`} amount={allowance.left} />
          )}
          <PoundsRow
            label={earned}
            sub={allowance === null ? undefined : `of ${pounds(allowance.limit)} tax-free`}
            amount={total}
          />
          {accounts.map((a) => (
            <LinkRow key={a.id} to={`/accounts/${a.id}`} label={a.name} value={pounds(a.amount)} />
          ))}
        </Rows>
        {allowance === null || total <= allowance.limit ? null : (
          <Notice tone="warning">
            {pounds(total - allowance.limit)} is above your allowance and may be taxed.
            {tax === null ? null : (
              <>
                {' '}
                <TaxText tax={tax} />
              </>
            )}
          </Notice>
        )}
        <OtherCurrency count={notCounted}>
          but what they paid as {kind} can be taxed too
        </OtherCurrency>
      </Card>
      <p className="text-meta">{children}</p>
    </>
  );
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
