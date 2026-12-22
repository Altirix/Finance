import type { AllowanceAnswer } from '@finance/core';
import type { ReactNode } from 'react';
import { Card, LinkRow, Rows } from '../components/Card';
import { Meter } from '../components/Meter';
import { Notice } from '../components/Notice';
import { OtherCurrency, pounds, PoundsRow, TaxText } from '../components/TaxParts';

type Allowance = AllowanceAnswer['dividends']['allowance'];
type Tax = AllowanceAnswer['dividends']['tax'];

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
