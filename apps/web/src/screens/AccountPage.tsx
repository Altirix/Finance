import {
  holdsMoney,
  type Account,
  type DailyValue,
  type EntryKind,
  type Holding,
  type Payment,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { accountGrowthQuery, accountQuery, accountsChanged, queryClient } from '../api/queries';
import { Link, useNavigate, useParams } from '../app/router';
import { useWide } from '../app/wide';
import { AmountHero, Money } from '../components/AmountHero';
import { AmountInput } from '../components/AmountInput';
import { Beside } from '../components/Beside';
import { ActionRow, ButtonRow, Card, NavRow, RowGroup, Rows } from '../components/Card';
import { ConfirmSheet } from '../components/ConfirmSheet';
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
  TrashIcon,
  UploadIcon,
} from '../components/icons';
import { Loaded, LoadProblem } from '../components/Loaded';
import { LongRows } from '../components/LongRows';
import { MainActions } from '../components/MainActions';
import { amountToInputText, formatAmount } from '../components/money';
import { RemoveButton, SaveRow } from '../components/SaveRow';
import { Screen } from '../components/Screen';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { useSubmit } from '../components/useSubmit';
import { accountSub, ownAmount, placeOf, valueWord } from './account-groups';
import { dayError, readAmount } from './amount-text';
import { GoalCard, GoalSheet, useGoal } from './GoalParts';
import { GrowthChart, GrowthDetails, usePeriod } from './GrowthParts';
import { HoldingRow } from './HoldingRow';
import { InterestCard, PaymentsCard, PaymentSheet } from './Payments';
import { RefreshButton, RefreshProblems, useRefresh } from './RefreshParts';

/** The providers whose exported files the app can read. */
const FILE_INSTITUTIONS: ReadonlySet<string> = new Set(['ajbell', 'investengine', 'freetrade']);

/** Older values stay closed until asked for: an account read daily has hundreds. */
const VALUES_SHOWN = 10;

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
  | { kind: 'payment'; payment: Payment | null; newKind?: EntryKind }
  | { kind: 'goal' }
  | { kind: 'delete' };

interface AccountViewProps {
  account: Account;
  values: readonly DailyValue[];
  holdings: readonly Holding[];
  notify: (message: string) => void;
}

function AccountView({ account, values, holdings, notify }: AccountViewProps) {
  const navigate = useNavigate();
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
      {wide ? actions : null}
      {money ? <AccountGrowth account={account} /> : null}
      {money ? null : <ValueChart account={account} values={values} />}
      {wide ? null : actions}
      <Beside>
        {goal === undefined || !money ? null : <GoalCard goal={goal} type={account.type} />}
      </Beside>
      {holdings.length === 0 ? null : (
        <Card id="holdings" title="Holdings">
          <Rows>
            {holdings.map((h) => (
              <HoldingRow key={h.instrumentId} holding={h} currency={account.currency} />
            ))}
          </Rows>
        </Card>
      )}
      {money ? (
        <>
          <PaymentsCard
            account={account}
            onOpen={(payment) => setSheet({ kind: 'payment', payment })}
          />
          <InterestCard
            account={account}
            onOpen={(payment) => setSheet({ kind: 'payment', payment })}
            onAdd={() => setSheet({ kind: 'payment', payment: null, newKind: 'interest' })}
          />
        </>
      ) : null}
      <Beside>
        {values.length === 0 ? null : (
          <Card id="values" title="Values">
            <LongRows items={values} limit={VALUES_SHOWN}>
              {(value) => (
                <ButtonRow
                  key={value.date}
                  label={dayText(value.date)}
                  value={shown(value.amount)}
                  onClick={() => setSheet({ kind: 'value', value })}
                />
              )}
            </LongRows>
          </Card>
        )}
        <RowGroup id="manage" heading="Manage">
          {connected ? (
            <li>
              <ActionRow Icon={EditIcon} End={null} label="Type in a value" onClick={typeValue} />
            </li>
          ) : null}
          {FILE_INSTITUTIONS.has(account.institution) ? (
            <>
              <li>
                <NavRow
                  Icon={UploadIcon}
                  label="Import files"
                  to={`/accounts/${account.id}/import`}
                />
              </li>
              <li>
                <NavRow Icon={ChartIcon} label="Prices" to={`/accounts/${account.id}/prices`} />
              </li>
            </>
          ) : null}
          {money ? (
            <>
              <li>
                <ActionRow
                  Icon={TargetIcon}
                  label={goal === undefined ? 'Set a goal' : 'Change the goal'}
                  sub="An amount to reach by a day"
                  onClick={() => setSheet({ kind: 'goal' })}
                />
              </li>
              <li>
                <NavRow
                  to={`/accounts/paid?account=${account.id}`}
                  Icon={HistoryIcon}
                  label="Money in and out"
                  sub="Paid in and taken out each tax year"
                />
              </li>
              <li>
                <NavRow
                  to={`/accounts/${account.id}/transfer/new`}
                  Icon={TransferIcon}
                  label="Record a transfer"
                  sub="A move from or to another provider"
                />
              </li>
            </>
          ) : null}
          <li>
            <ActionRow
              Icon={TrashIcon}
              End={null}
              danger
              label="Delete account"
              onClick={() => setSheet({ kind: 'delete' })}
            />
          </li>
        </RowGroup>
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
          newKind={sheet.newKind ?? 'contribution'}
          onClose={close}
          onDone={(message) => {
            close();
            notify(message);
          }}
        />
      ) : null}
      {sheet?.kind === 'delete' ? (
        <ConfirmSheet
          portal
          title="Delete this account?"
          closeLabel="Keep the account"
          name={account.name}
          meta={placeOf(account)}
          yes="Delete account"
          failed="The account was not deleted. Try again."
          onClose={close}
          onYes={async () => {
            await api.deleteAccount(account.id);
            await navigate('/accounts', {
              replace: true,
              state: { notice: `${account.name} was deleted.` },
            });
            queryClient.removeQueries({ queryKey: accountQuery(account.id).queryKey });
            await accountsChanged();
          }}
        >
          <p>
            {money
              ? 'Its values, holdings, payments and history go too. This cannot be undone.'
              : 'Its values go too. If you sold it or paid it off, add a value of 0 instead to keep its history.'}
          </p>
        </ConfirmSheet>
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
  const growth = query.data;
  if (query.isError) {
    return <LoadProblem query={query} />;
  }
  return (
    <>
      {growth == null ? null : (
        <GrowthChart
          growth={growth}
          currency={account.currency}
          period={period}
          onPeriod={setPeriod}
          stale={query.isPlaceholderData}
        />
      )}
      <Beside>
        {growth == null ? null : (
          <GrowthDetails summary={growth.summary} currency={account.currency} />
        )}
        {growth == null || growth.summary.hasPayments || growth.summary.gain === 0 ? null : (
          <p className="empty-line">
            No payments are recorded here, so every change in value counts as growth.
          </p>
        )}
      </Beside>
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
