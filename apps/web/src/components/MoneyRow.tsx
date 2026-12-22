import type { ReactNode } from 'react';
import { Row } from './Card';
import { formatAmount } from './money';

/** The figure at the end of a row, in the app's digits. It never wraps. */
export function Figure({ children }: { children: ReactNode }) {
  return <span className="text-amount split-line__amount">{children}</span>;
}

interface MoneyRowProps {
  label: ReactNode;
  sub?: ReactNode;
  amount: number;
  currency: string;
}

/** A row that says how much: "Paid in · £ 1,250.00". */
export function MoneyRow({ label, sub, amount, currency }: MoneyRowProps) {
  return (
    <Row label={label} sub={sub}>
      <Figure>{formatAmount(amount, currency)}</Figure>
    </Row>
  );
}
