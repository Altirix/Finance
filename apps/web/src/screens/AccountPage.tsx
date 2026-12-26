import {
  filesAreEnough,
  givesFiles,
  holdsMoney,
  type Account,
  type DailyValue,
  type HistoryGap,
  type Holding,
  type Payment,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { accountGrowthQuery, accountQuery, accountsChanged } from '../api/queries';
import { Link, useParams } from '../app/router';
import { useWide } from '../app/wide';
import { AmountHero, Money } from '../components/AmountHero';
import { AmountInput } from '../components/AmountInput';
import { Beside } from '../components/Beside';
import { Card, List, Row, RowGroup, Rows } from '../components/Card';
import { dayText, today } from '../components/dates';
import { DateRow, FieldProblems, problemsOf } from '../components/FieldRow';
import { HistoryChart } from '../components/HistoryChart';
import {
  ChartIcon,
  EditIcon,
  HistoryIcon,
  PlusIcon,
  TargetIcon,
  TransferIcon,
  UploadIcon,
} from '../components/icons';
import { Loaded, LoadProblem } from '../components/Loaded';
import { MainActions } from '../components/MainActions';
import { amountToInputText, formatAmount } from '../components/money';
import { RemoveButton, SaveRow } from '../components/SaveRow';
import { Screen } from '../components/Screen';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { useSubmit } from '../components/useSubmit';
import { accountSub, ownAmount, valueWord } from './account-groups';
import { dayError, readAmount } from './amount-text';
import { MissingRow } from './GapParts';
import { GoalCard, GoalSheet, useGoal } from './GoalParts';
import { GrowthChart, HowItGrewRow, usePeriod } from './GrowthParts';
import { HoldingRow } from './HoldingRow';
import { History, PaymentSheet } from './Payments';
import { RefreshButton, RefreshProblems, useRefresh } from './RefreshParts';

export function AccountPage() {
  const { accountId = '' } = useParams<'accountId'>();
  const detail = useQuery(accountQuery(accountId));
  const toast = useToast();
  return (
    <Screen
      title={detail.data?.account.name ?? 'Account'}
      backTo="/accounts"
      action={
        detail.data === undefined ? undefined : (
          <Link
            to={`/accounts/${accountId}/edit`}
            className="icon-button icon-button--framed"
            aria-label="Edit account"
          >
            <EditIcon className="icon icon-button__icon" />
          </Link>
        )
      }
      toast={toast}
    >
      <Loaded query={detail}>
        {(data) => <AccountView key={accountId} {...data} notify={toast.show} />}
      </Loaded>
    </Screen>
  );
}

type OpenSheet =
  | { kind: 'value'; value: DailyValue | null }
  | { kind: 'payment'; payment: Payment | null }
  | { kind: 'goal' };

interface AccountViewProps {
  account: Account;
  values: readonly DailyValue[];
  holdings: readonly Holding[];
  gap: HistoryGap | null;
  notify: (message: string) => void;
}

function AccountView({ account, values, holdings, gap, notify }: AccountViewProps) {
  const wide = useWide();
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const refresh = useRefresh(notify, account.id);
  const goal = useGoal(account.id);
  const connected = refresh.connections.length > 0;
  const typeValue = () => setSheet({ kind: 'value', value: null });
  const close = () => setSheet(null);
  const money = holdsMoney(account.type);
  const shown = (amount: number) => formatAmount(ownAmount(account.type, amount), account.currency);
  const actions = money ? (
    <MainActions grow={!wide}>
      <button
        type="button"
        className="button"
        onClick={() => setSheet({ kind: 'payment', payment: null })}
      >
        <PlusIcon className="icon" />
        Add payment
      </button>
    </MainActions>
  ) : null;
  return (
    <div className="stack">
      <AmountHero
        label={
          account.latest === null
            ? 'No value yet'
            : `${valueWord(account.type)} · ${dayText(account.latest.date)}`
        }
        sub={accountSub(account)}
        action={
          <RefreshButton
            refresh={refresh}
            label="Update value"
            onType={connected ? undefined : typeValue}
          />
        }
      >
        {account.latest === null ? undefined : <Money text={shown(account.latest.amount)} />}
      </AmountHero>
      <RefreshProblems refresh={refresh} />
      {actions}
      {gap === null ? null : <MissingRow accountId={account.id} gap={gap} />}
      {money ? <AccountGrowth account={account} /> : null}
      {money ? null : <ValueChart account={account} values={values} />}
      <Beside>
        {goal === undefined || !money ? null : <GoalCard goal={goal} type={account.type} />}
      </Beside>
      {holdings.length === 0 ? null : (
        <List id="holdings" title="Holdings">
          <Rows>
            {holdings.map((h) => (
              <HoldingRow key={h.instrumentId} holding={h} currency={account.currency} />
            ))}
          </Rows>
        </List>
      )}
      <History
        account={account}
        values={values}
        onPayment={(payment) => setSheet({ kind: 'payment', payment })}
        onValue={(value) => setSheet({ kind: 'value', value })}
      />
      <Beside>
        {money || connected ? (
          <RowGroup id="manage" heading="Manage">
            {connected ? <Row Icon={EditIcon} label="Type in a value" onClick={typeValue} /> : null}
            {filesAreEnough(account.institution) ||
            (connected && givesFiles(account.institution)) ? (
              <>
                <Row Icon={UploadIcon} label="Import files" to={`/accounts/${account.id}/import`} />
                <Row Icon={ChartIcon} label="Prices" to={`/accounts/${account.id}/prices`} />
              </>
            ) : null}
            {money ? (
              <>
                <Row
                  Icon={TargetIcon}
                  label={goal === undefined ? 'Set a goal' : 'Change the goal'}
                  sub="An amount to reach by a day"
                  onClick={() => setSheet({ kind: 'goal' })}
                />
                <Row
                  to={`/more/paid?account=${account.id}`}
                  Icon={HistoryIcon}
                  label="Money in and out"
                  sub="Paid in and taken out each tax year"
                />
                <Row
                  to={`/accounts/${account.id}/transfer/new`}
                  Icon={TransferIcon}
                  label="Record a transfer"
                  sub="A move from or to another provider"
                />
              </>
            ) : null}
          </RowGroup>
        ) : null}
      </Beside>
      {sheet?.kind === 'value' ? (
        <ValueSheet
          account={account}
          value={sheet.value}
          onClose={close}
          onDone={(message) => {
            close();
            notify(message);
          }}
        />
      ) : null}
      {sheet?.kind === 'goal' ? (
        <GoalSheet
          account={account}
          goal={goal}
          onClose={close}
          onDone={(message) => {
            close();
            notify(message);
          }}
        />
      ) : null}
      {sheet?.kind === 'payment' ? (
        <PaymentSheet
          account={account}
          payment={sheet.payment}
          onClose={close}
          onDone={(message) => {
            close();
            notify(message);
          }}
        />
      ) : null}
    </div>
  );
}

/** What a home or a debt was at each value: there are no payments, so no growth to show. */
function ValueChart({ account, values }: { account: Account; values: readonly DailyValue[] }) {
  return (
    <HistoryChart
      label={`${valueWord(account.type)} over time`}
      currency={account.currency}
      points={[...values]
        .reverse()
        .map(({ date, amount }) => ({ date, value: ownAmount(account.type, amount) }))}
    />
  );
}

/** Nothing for a bank account, or before the first value. */
function AccountGrowth({ account }: { account: Account }) {
  const { period, setPeriod, from } = usePeriod();
  const query = useQuery(accountGrowthQuery(account.id, from));
  const growth = query.data?.growth;
  if (query.isError) {
    return <LoadProblem query={query} />;
  }
  return (
    <>
      {growth == null ? null : (
        <GrowthChart
          growth={growth}
          past={query.data?.past ?? null}
          currency={account.currency}
          period={period}
          onPeriod={setPeriod}
          stale={query.isPlaceholderData}
        />
      )}
      <Beside>{growth == null ? null : <HowItGrewRow account={account.id} />}</Beside>
    </>
  );
}

interface ValueSheetProps {
  account: Account;
  /** The stored value to change, or null for a new one. */
  value: DailyValue | null;
  onClose: () => void;
  onDone: (message: string) => void;
}

/** Types in what the account was worth on a day, or changes or removes a stored value. */
function ValueSheet({ account, value, onClose, onDone }: ValueSheetProps) {
  const { currency, type } = account;
  const [text, setText] = useState(
    value === null ? '' : amountToInputText(ownAmount(type, value.amount), currency),
  );
  const [date, setDate] = useState(value?.date ?? today());
  const amount = readAmount(text, currency);
  const badDay = dayError(date, today());
  const form = useSubmit(problemText, () => {
    if (amount.amount === null) return 'value-amount';
    if (badDay !== null) return 'value-date';
    const minor = ownAmount(type, amount.amount);
    return async () => {
      await api.setValue(account.id, date, minor);
      await accountsChanged();
      onDone('Value saved.');
    };
  });
  const dayProblem = form.attempted ? badDay : null;
  return (
    <Sheet
      title={value === null ? 'Update value' : dayText(value.date)}
      busy={form.busy}
      onClose={onClose}
    >
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        <AmountInput
          id="value-amount"
          label={valueWord(type)}
          currency={currency}
          value={text}
          error={form.attempted ? amount.error : null}
          autoFocus
          onChange={setText}
        />
        {value === null ? (
          <>
            <Card id="value-day" title="Day">
              <Rows>
                <DateRow
                  id="value-date"
                  label="Value on"
                  value={date}
                  error={dayProblem}
                  onChange={setDate}
                />
              </Rows>
            </Card>
            <FieldProblems
              problems={problemsOf([{ id: 'value-date', value: date, error: dayProblem }])}
            />
          </>
        ) : null}
        <SaveRow form={form} />
        {value === null ? null : (
          <RemoveButton
            form={form}
            run={async () => {
              await api.deleteValue(account.id, value.date);
              await accountsChanged();
              onDone('Value removed.');
            }}
          >
            Remove this value
          </RemoveButton>
        )}
      </form>
    </Sheet>
  );
}
