import { HOME_CURRENCY, spendingCategoryLabel, type SpendingAnswer } from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { spendingQuery } from '../api/queries';
import { Link } from '../app/router';
import { About } from '../components/About';
import { AmountHero, Money } from '../components/AmountHero';
import { Card, PlainRows, Row, Rows } from '../components/Card';
import { dayText, monthText } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { PlusIcon, WalletIcon } from '../components/icons';
import { Loaded } from '../components/Loaded';
import { LongRows } from '../components/LongRows';
import { formatAmount } from '../components/money';
import { Picker, Pickers } from '../components/Picker';
import { RowSheet } from '../components/RowSheet';
import { Screen } from '../components/Screen';
import { useEditing } from '../components/useEditing';
import { plural } from '../components/words';
import { CategorySheet } from './SpendingForms';

type Payment = SpendingAnswer['payments'][number];
const PAYMENTS_SHOWN = 20;
const amountText = (amount: number) => formatAmount(amount, HOME_CURRENCY);

/** What the bank accounts paid in a month, by category. */
export function Spending() {
  const [month, setMonth] = useState<string | null>(null);
  const answer = useQuery(spendingQuery(month));
  const { editing, edit, toast, sheet } = useEditing<Payment>();
  return (
    <Screen title="Spending" backTo="/more" toast={toast}>
      <Loaded query={answer}>
        {(data) => (
          <>
            {data.months.length === 0 ? (
              <NoPayments />
            ) : (
              <Month answer={data} onMonth={setMonth} onOpen={edit} />
            )}
            {editing === null ? null : <CategorySheet payment={editing} {...sheet} />}
          </>
        )}
      </Loaded>
    </Screen>
  );
}

function NoPayments() {
  return (
    <EmptyState
      icon={<WalletIcon />}
      title="No payments yet"
      text="Connect a bank, and Finance sorts what you spend into categories."
      action={
        <Link to="/more/connections/new" className="button">
          <PlusIcon className="icon" />
          Add connection
        </Link>
      }
    />
  );
}

interface MonthProps {
  answer: SpendingAnswer;
  onMonth: (month: string) => void;
  onOpen: (payment: Payment) => void;
}

function Month({ answer, onMonth, onOpen }: MonthProps) {
  const { month, months, payments, categories, income, notCounted } = answer;
  return (
    <div className="stack">
      <Pickers>
        <Picker
          id="month"
          label="Month"
          value={month}
          options={months}
          name={monthText}
          onChange={onMonth}
        />
      </Pickers>
      <AmountHero
        label={`Spent in ${monthText(month)}`}
        sub={[
          beforeText(answer),
          income === 0 ? undefined : `${formatAmount(income, HOME_CURRENCY)} came in`,
        ]
          .filter((line) => line !== undefined)
          .join('. ')}
      >
        <Money text={amountText(answer.spent)} />
      </AmountHero>
      <Card id="categories" title="By category">
        {categories.length === 0 ? (
          <p className="empty-line">Nothing was spent in this month.</p>
        ) : (
          <Rows>
            {categories.map(({ category, amount, count }) => (
              <PaymentsRow
                key={category}
                label={spendingCategoryLabel(category)}
                sub={plural(count, 'payment')}
                value={amountText(amount)}
                month={month}
                payments={payments.filter((p) => p.category === category)}
                onOpen={onOpen}
              />
            ))}
          </Rows>
        )}
      </Card>
      <PlainRows>
        {payments.length === 0 ? null : (
          <PaymentsRow
            label="All payments"
            sub={plural(payments.length, 'payment')}
            month={month}
            payments={payments}
            onOpen={onOpen}
          />
        )}
        <Row to="/more/spending/rules" label="Rules" sub="Sort payments by their name" />
      </PlainRows>
      <About>
        <p>
          Money moved between your own accounts, or into savings, is not spending. A refund comes
          off its category.
          {notCounted === 0
            ? null
            : ` ${plural(notCounted, 'account')} in another currency ${notCounted === 1 ? 'is' : 'are'} left out.`}
        </p>
      </About>
    </div>
  );
}

interface PaymentsRowProps {
  label: string;
  sub: string;
  value?: string;
  month: string;
  payments: readonly Payment[];
  onOpen: (payment: Payment) => void;
}

/** A row that opens some of the month's payments. A press on one of them picks its category. */
function PaymentsRow({ month, payments, onOpen, ...row }: PaymentsRowProps) {
  return (
    <RowSheet {...row}>
      {(close) => (
        <Card id="payments" title={monthText(month)}>
          <LongRows items={payments} limit={PAYMENTS_SHOWN}>
            {(payment) => (
              <Row
                key={payment.id}
                label={payment.payee}
                sub={`${dayText(payment.date)} · ${spendingCategoryLabel(payment.category)} · ${payment.accountName}`}
                value={amountText(payment.amount)}
                onClick={() => {
                  close();
                  onOpen(payment);
                }}
              />
            )}
          </LongRows>
        </Card>
      )}
    </RowSheet>
  );
}

/** "£ 20.00 less than in Nov 2026", up to the same day while the month runs. */
function beforeText({ spent, before, month, months }: SpendingAnswer): string | undefined {
  if (before === null) return undefined;
  const more = spent - before.spent;
  const name = `${month === months[0] ? 'by this day in' : 'in'} ${monthText(before.month)}`;
  if (more === 0) return `The same as ${name}`;
  return `${amountText(Math.abs(more))} ${more > 0 ? 'more' : 'less'} than ${name}`;
}
