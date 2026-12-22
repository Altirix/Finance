import {
  BILL_DAYS,
  billPeriodLabel,
  HOME_CURRENCY,
  type Account,
  type BillsAnswer,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { accountsQuery, billsQuery } from '../api/queries';
import { About } from '../components/About';
import { AmountHero, Money } from '../components/AmountHero';
import { Card, PlainRows, Row, Rows } from '../components/Card';
import { dayText, today } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { PlusIcon, ReceiptIcon } from '../components/icons';
import { Loaded } from '../components/Loaded';
import { LongRows } from '../components/LongRows';
import { MainActions } from '../components/MainActions';
import { formatAmount } from '../components/money';
import { Notice } from '../components/Notice';
import { RowFigures } from '../components/RowFigures';
import { RowSheet } from '../components/RowSheet';
import { Screen } from '../components/Screen';
import { useEditing } from '../components/useEditing';
import { BillSheet, cashAccounts, type BillDraft } from './BillSheet';
import { AddAccountLink } from './NoAccounts';

type Bill = BillsAnswer['bills'][number];
type AccountBills = BillsAnswer['accounts'][number];

const UPCOMING_SHOWN = 8;

/** Bills and regular income: what is due, and what each account should hold after it. */
export function Bills() {
  const answer = useQuery(billsQuery);
  const accounts = useQuery(accountsQuery);
  const { editing, edit, toast, sheet } = useEditing<BillDraft>();
  const add = (
    <button type="button" className="button" onClick={() => edit({ id: null, bill: null })}>
      <PlusIcon className="icon" />
      Add bill
    </button>
  );
  return (
    <Screen title="Bills" backTo="/more" toast={toast}>
      <Loaded query={accounts}>
        {(all) => (
          <Loaded query={answer}>
            {(data) => (
              <div className="stack">
                {data.bills.length === 0 ? (
                  <EmptyState
                    icon={<ReceiptIcon />}
                    title="No bills yet"
                    text="Add what leaves your account regularly, and your wages, to see what is left after each one."
                    action={cashAccounts(all).length === 0 ? <AddAccountLink /> : add}
                  />
                ) : (
                  <>
                    <DueSoon accounts={data.accounts} />
                    <MainActions grow>{add}</MainActions>
                    {data.accounts.map((account) => (
                      <Upcoming key={account.id} account={account} bills={data.bills} />
                    ))}
                  </>
                )}
                <Found answer={data} all={all} onEdit={edit} />
                <AllBills answer={data} all={all} onEdit={edit} />
                {data.bills.length === 0 ? null : (
                  <About>
                    <p>
                      For an account that is read from the bank, a bill counts until its payment is
                      seen there. Otherwise the ones due after the day of the balance count.
                    </p>
                  </About>
                )}
              </div>
            )}
          </Loaded>
        )}
      </Loaded>
      {editing === null || accounts.data === undefined ? null : (
        <BillSheet draft={editing} accounts={cashAccounts(accounts.data)} {...sheet} />
      )}
    </Screen>
  );
}

const nameIn = (accounts: readonly { id: string; name: string }[]) => (id: string) =>
  accounts.find((a) => a.id === id)?.name ?? '';

const currencyIn = (accounts: readonly Account[], id: string) =>
  accounts.find((a) => a.id === id)?.currency ?? HOME_CURRENCY;

function DueSoon({ accounts }: { accounts: readonly AccountBills[] }) {
  const amounts = accounts
    .filter((a) => a.currency === HOME_CURRENCY)
    .flatMap((a) => a.upcoming.map((u) => u.amount));
  const sum = (some: number[]) => some.reduce((total, amount) => total + amount, 0);
  const comesIn = sum(amounts.filter((a) => a > 0));
  return (
    <AmountHero
      label={`Due in the next ${BILL_DAYS} days`}
      sub={comesIn === 0 ? undefined : `${formatAmount(comesIn, HOME_CURRENCY)} comes in`}
    >
      <Money text={formatAmount(-sum(amounts.filter((a) => a < 0)), HOME_CURRENCY)} />
    </AmountHero>
  );
}

/** One account's balance now, then what is due with the balance expected after it. */
function Upcoming({ account, bills }: { account: AccountBills; bills: readonly Bill[] }) {
  const { id, name, currency, balance, upcoming } = account;
  const short = upcoming.find((u) => u.after !== null && u.after < 0);
  return (
    <>
      <Card id={`upcoming-${id}`} title={name}>
        <Rows>
          {balance === null ? null : (
            <Row
              label="Balance"
              sub={dayText(balance.date)}
              value={formatAmount(balance.amount, currency)}
            />
          )}
        </Rows>
        {upcoming.length === 0 ? (
          <p className="empty-line">Nothing is due in the next {BILL_DAYS} days.</p>
        ) : (
          <LongRows items={upcoming} limit={UPCOMING_SHOWN}>
            {({ billId, date, amount, after }) => (
              <Row
                key={`${billId}-${date}`}
                label={nameIn(bills)(billId)}
                sub={date < today() ? `${dayText(date)}, not in the balance yet` : dayText(date)}
                value={
                  <RowFigures
                    value={formatAmount(amount, currency)}
                    note={after === null ? undefined : `${formatAmount(after, currency)} left`}
                  />
                }
              />
            )}
          </LongRows>
        )}
      </Card>
      <Notice tone="warning">
        {short !== undefined &&
          `${name} is expected to go below zero on ${dayText(short.date)}, after ${nameIn(bills)(short.billId)}.`}
      </Notice>
    </>
  );
}

interface ListProps {
  answer: BillsAnswer;
  all: readonly Account[];
  onEdit: (draft: BillDraft) => void;
}

/** Payments that look like a bill and are not in the list. */
function Found({ answer, all, onEdit }: ListProps) {
  const { found } = answer;
  if (found.length === 0) return null;
  return (
    <PlainRows>
      <RowSheet
        label="Found in your payments"
        sub="These look regular, and are not in your bills yet"
        value={found.length}
      >
        {(close) => (
          <Card id="found-bills" title="Press one to add it">
            <Rows>
              {found.map((bill) => (
                <Row
                  key={`${bill.accountId}-${bill.text}-${bill.amount}`}
                  label={bill.name}
                  sub={`${billPeriodLabel(bill.every)} · ${nameIn(all)(bill.accountId)}`}
                  value={formatAmount(bill.amount, currencyIn(all, bill.accountId))}
                  onClick={() => {
                    close();
                    onEdit({ id: null, bill });
                  }}
                />
              ))}
            </Rows>
          </Card>
        )}
      </RowSheet>
    </PlainRows>
  );
}

function AllBills({ answer, all, onEdit }: ListProps) {
  if (answer.bills.length === 0) return null;
  return (
    <Card id="all-bills" title="All bills and income" count={answer.bills.length}>
      <Rows>
        {answer.bills.map((bill) => {
          const { id, name, every, accountId, amount, last } = bill;
          const currency = currencyIn(all, accountId);
          return (
            <Row
              key={id}
              label={name}
              sub={[
                billPeriodLabel(every),
                nameIn(all)(accountId),
                ...(last === null
                  ? []
                  : [
                      `last ${formatAmount(Math.abs(last.amount), currency)} on ${dayText(last.date)}`,
                    ]),
              ].join(' · ')}
              value={formatAmount(amount, currency)}
              onClick={() => onEdit({ id, bill })}
            />
          );
        })}
      </Rows>
    </Card>
  );
}
