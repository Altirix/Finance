import {
  accountTypeLabel,
  institutionName,
  type Account,
  type DailyValue,
  type EntryKind,
  type Holding,
  type Payment,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api, problemText } from '../api/client';
import { accountGrowthQuery, accountQuery, accountsChanged, queryClient } from '../api/queries';
import { Link, useNavigate, useParams } from '../app/router';
import { useWide } from '../app/wide';
import { AmountHero, Money } from '../components/AmountHero';
import { AmountInput } from '../components/AmountInput';
import { Beside } from '../components/Beside';
import { BottomSheet } from '../components/BottomSheet';
import { ActionRow, Card, NavRow, RowGroup, Rows } from '../components/Card';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { dayText, today } from '../components/dates';
import { FieldProblems, FieldRow, problemsOf } from '../components/FieldRow';
import {
  ChartIcon,
  EditIcon,
  HistoryIcon,
  PlusIcon,
  TransferIcon,
  TrashIcon,
  UploadIcon,
} from '../components/icons';
import { MainActions } from '../components/MainActions';
import { amountToInputText, cleanAmountText, formatAmount } from '../components/money';
import { FieldError } from '../components/Notice';
import { PageHeader } from '../components/PageHeader';
import { Toast, useToast } from '../components/Toast';
import { useModal } from '../components/useModal';
import { useSubmit } from '../components/useSubmit';
import { dayError, readAmount } from './amount-text';
import { GrowthChart, GrowthDetails, usePeriod } from './GrowthParts';
import { HoldingRow } from './HoldingRow';
import { LoadProblem, Skeleton } from './parts';
import { InterestCard, PaymentsCard, PaymentSheet } from './Payments';
import { RefreshButton, RefreshProblems, useRefresh } from './RefreshParts';
import '../styles/details-card.css';

/** The providers whose exported files the app can read. */
const FILE_INSTITUTIONS: ReadonlySet<string> = new Set(['ajbell', 'investengine']);

/** Older values stay closed until asked for: an account read daily has hundreds. */
const VALUES_SHOWN = 10;

export function AccountPage() {
  const { accountId = '' } = useParams<'accountId'>();
  const detail = useQuery(accountQuery(accountId));
  const toast = useToast();
  return (
    <section aria-labelledby="screen-title">
      <PageHeader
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
      />
      {detail.data !== undefined ? (
        <AccountView key={accountId} {...detail.data} notify={toast.show} />
      ) : detail.isError ? (
        <LoadProblem error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <Skeleton />
      )}
      <Toast message={toast.message} onDone={toast.clear} />
    </section>
  );
}

type Sheet =
  | { kind: 'value'; value: DailyValue | null }
  | { kind: 'payment'; payment: Payment | null; newKind?: EntryKind }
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
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const refresh = useRefresh(notify, account.id);
  const connected = refresh.connections.length > 0;
  const typeValue = () => setSheet({ kind: 'value', value: null });
  const [all, setAll] = useState(false);
  const close = () => setSheet(null);
  const shown = all ? values : values.slice(0, VALUES_SHOWN);
  const actions = (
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
  );
  return (
    <div className="stack">
      <AmountHero
        label={account.latest === null ? 'No value yet' : `Value · ${dayText(account.latest.date)}`}
        sub={`${institutionName(account.institution)} · ${accountTypeLabel(account.type)}`}
        action={
          <RefreshButton
            refresh={refresh}
            label="Update value"
            onType={connected ? undefined : typeValue}
          />
        }
      >
        {account.latest === null ? undefined : (
          <Money text={formatAmount(account.latest.amount, account.currency)} />
        )}
      </AmountHero>
      <RefreshProblems refresh={refresh} />
      {wide ? actions : null}
      <AccountGrowth account={account} />
      {wide ? null : actions}
      {holdings.length === 0 ? null : (
        <Card id="holdings" title="Holdings">
          <Rows>
            {holdings.map((h) => (
              <HoldingRow key={h.instrumentId} holding={h} currency={account.currency} />
            ))}
          </Rows>
        </Card>
      )}
      <PaymentsCard
        account={account}
        onOpen={(payment) => setSheet({ kind: 'payment', payment })}
      />
      <InterestCard
        account={account}
        onOpen={(payment) => setSheet({ kind: 'payment', payment })}
        onAdd={() => setSheet({ kind: 'payment', payment: null, newKind: 'interest' })}
      />
      <Beside>
        {values.length === 0 ? null : (
          <Card id="values" title="Values">
            <Rows>
              {shown.map((value) => (
                <li key={value.date}>
                  <button
                    type="button"
                    className="split-line link-row value-row"
                    onClick={() => setSheet({ kind: 'value', value })}
                  >
                    <span className="split-line__who">{dayText(value.date)}</span>
                    <span className="text-amount">
                      {formatAmount(value.amount, account.currency)}
                    </span>
                  </button>
                </li>
              ))}
            </Rows>
            {shown.length === values.length ? null : (
              <button type="button" className="button button--ghost" onClick={() => setAll(true)}>
                Show all {values.length}
              </button>
            )}
          </Card>
        )}
        <RowGroup id="manage" heading="Manage">
          {connected ? (
            <li>
              <ActionRow
                Icon={EditIcon}
                End={null}
                label="Type in a value"
                sub="For a day that was not read"
                onClick={typeValue}
              />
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
          meta={institutionName(account.institution)}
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
          <p>Its values, holdings, payments and history go too. This cannot be undone.</p>
        </ConfirmSheet>
      ) : null}
    </div>
  );
}

/** Nothing for a bank account, or before the first value. */
function AccountGrowth({ account }: { account: Account }) {
  const { period, setPeriod, from } = usePeriod();
  const query = useQuery(accountGrowthQuery(account.id, from));
  const growth = query.data;
  if (query.isError) {
    return <LoadProblem error={query.error} onRetry={() => void query.refetch()} />;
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
  const titleId = useId();
  const { currency } = account;
  const [text, setText] = useState(value === null ? '' : amountToInputText(value.amount, currency));
  const [date, setDate] = useState(value?.date ?? today());
  const amount = readAmount(text, currency);
  const badDay = dayError(date, today());
  const form = useSubmit(problemText, () => {
    if (amount.amount === null) return 'value-amount';
    if (badDay !== null) return 'value-date';
    const minor = amount.amount;
    return async () => {
      await api.setValue(account.id, date, minor);
      await accountsChanged();
      onDone('Value saved.');
    };
  });
  const modal = useModal(onClose, form.busy);
  const dayProblem = form.attempted ? badDay : null;
  return (
    <BottomSheet
      modal={modal}
      titleId={titleId}
      title={value === null ? 'Update value' : dayText(value.date)}
      closeLabel="Close"
      busy={form.busy}
      onClose={onClose}
    >
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        <AmountInput
          id="value-amount"
          label="Value"
          currency={currency}
          value={text}
          error={form.attempted ? amount.error : null}
          autoFocus
          onChange={(next) => setText(cleanAmountText(next))}
        />
        {value === null ? (
          <>
            <Card id="value-day" title="Day">
              <Rows>
                <FieldRow
                  id="value-date"
                  name="value-date"
                  type="date"
                  label="Value on"
                  max={today()}
                  value={date}
                  error={dayProblem}
                  onChange={(event) => setDate(event.target.value)}
                />
              </Rows>
            </Card>
            <FieldProblems
              problems={problemsOf([{ id: 'value-date', value: date, error: dayProblem }])}
            />
          </>
        ) : null}
        <FieldError>{form.problem}</FieldError>
        <button type="submit" className="button button--block" disabled={form.busy}>
          {form.busy ? 'Saving' : 'Save'}
        </button>
        {value === null ? null : (
          <button
            type="button"
            className="button button--block button--secondary"
            disabled={form.busy}
            onClick={() =>
              form.run(async () => {
                await api.deleteValue(account.id, value.date);
                await accountsChanged();
                onDone('Value removed.');
              })
            }
          >
            Remove this value
          </button>
        )}
      </form>
    </BottomSheet>
  );
}
