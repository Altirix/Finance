import {
  HOME_CURRENCY,
  spendingCategoryLabel,
  type SpendingAnswer,
  type SpendingCategory,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { spendingQuery } from '../api/queries';
import { Link } from '../app/router';
import { AmountHero, Money } from '../components/AmountHero';
import { ButtonRow, Card, NavRow, PlainRows, Rows, SelectRow } from '../components/Card';
import { dayText, monthText } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { EditIcon, PlusIcon, WalletIcon } from '../components/icons';
import { Loaded } from '../components/Loaded';
import { LongRows } from '../components/LongRows';
import { formatAmount } from '../components/money';
import { MoneyRow } from '../components/MoneyRow';
import { Screen } from '../components/Screen';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { plural } from '../components/words';
import { CategorySheet } from './SpendingForms';

type Payment = SpendingAnswer['payments'][number];
type Open =
  { kind: 'category'; category: SpendingCategory | null } | { kind: 'payment'; payment: Payment };

const PAYMENTS_SHOWN = 10;
const amountText = (amount: number) => formatAmount(amount, HOME_CURRENCY);

/** What the bank accounts paid in a month, by category. */
export function Spending() {
  const [month, setMonth] = useState<string | null>(null);
  const answer = useQuery(spendingQuery(month));
  const [open, setOpen] = useState<Open | null>(null);
  const toast = useToast();
  const close = () => setOpen(null);
  return (
    <Screen title="Spending" backTo="/more" toast={toast}>
      <Loaded query={answer}>
        {(data) => (
          <>
            {data.months.length === 0 ? (
              <NoPayments />
            ) : (
              <Month answer={data} onMonth={setMonth} onOpen={setOpen} />
            )}
            {open?.kind === 'category' ? (
              <Sheet title={spendingCategoryLabel(open.category)} onClose={close}>
                <Card id="category-payments" title={monthText(data.month)}>
                  <Rows>
                    {data.payments
                      .filter((p) => p.category === open.category)
                      .map((p) => (
                        <PaymentRow key={p.id} payment={p} onOpen={setOpen} />
                      ))}
                  </Rows>
                </Card>
              </Sheet>
            ) : null}
            {open?.kind === 'payment' ? (
              <CategorySheet
                payment={open.payment}
                onClose={close}
                onDone={(message) => {
                  close();
                  toast.show(message);
                }}
              />
            ) : null}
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
  onOpen: (what: Open) => void;
}

function Month({ answer, onMonth, onOpen }: MonthProps) {
  const { month, months, payments, categories, income, notCounted } = answer;
  return (
    <div className="stack">
      <AmountHero label={`Spent in ${monthText(month)}`} sub={beforeText(answer)}>
        <Money text={amountText(answer.spent)} />
      </AmountHero>
      <Card id="spending-month" title="Month">
        <Rows>
          <SelectRow
            id="month"
            label="Month"
            value={month}
            options={months}
            name={monthText}
            onChange={onMonth}
          />
          <MoneyRow label="Income" amount={income} currency={HOME_CURRENCY} />
        </Rows>
      </Card>
      <Card id="categories" title="By category">
        {categories.length === 0 ? (
          <p className="empty-line">Nothing was spent in this month.</p>
        ) : (
          <Rows>
            {categories.map(({ category, amount, count }) => (
              <ButtonRow
                key={category}
                label={spendingCategoryLabel(category)}
                sub={plural(count, 'payment')}
                value={amountText(amount)}
                onClick={() => onOpen({ kind: 'category', category })}
              />
            ))}
          </Rows>
        )}
      </Card>
      <PlainRows>
        <li>
          <NavRow
            to="/more/spending/rules"
            Icon={EditIcon}
            label="Rules"
            sub="Sort payments by their name"
          />
        </li>
      </PlainRows>
      {payments.length === 0 ? null : (
        <Card id="payments" title="Payments" count={payments.length}>
          <LongRows key={month} items={payments} limit={PAYMENTS_SHOWN}>
            {(p) => <PaymentRow key={p.id} payment={p} onOpen={onOpen} />}
          </LongRows>
        </Card>
      )}
      <p className="text-meta">
        Money moved between your own accounts, or into savings, is not spending. A refund comes off
        its category.
        {notCounted === 0
          ? null
          : ` ${plural(notCounted, 'account')} in another currency ${notCounted === 1 ? 'is' : 'are'} left out.`}
      </p>
    </div>
  );
}

function PaymentRow({ payment, onOpen }: { payment: Payment; onOpen: (what: Open) => void }) {
  const { payee, date, category, accountName, amount } = payment;
  return (
    <ButtonRow
      label={payee}
      sub={`${dayText(date)} · ${spendingCategoryLabel(category)} · ${accountName}`}
      value={amountText(amount)}
      onClick={() => onOpen({ kind: 'payment', payment })}
    />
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
