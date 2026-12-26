import {
  ACCOUNT_TYPES,
  accountTypeLabel,
  canBeFlexible,
  holdsMoney,
  INSTITUTION_IDS,
  INSTITUTIONS,
  institutionName,
  isDebt,
  MAX_ACCOUNT_NAME,
  type Account,
  type AccountType,
  type ConnectionList,
  type InstitutionId,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { accountQuery, accountsChanged, connectionsQuery, queryClient } from '../api/queries';
import { useLocation, useNavigate, useParams } from '../app/router';
import { navigateUp, originState } from '../app/up';
import { AmountInput } from '../components/AmountInput';
import { Card, PlainRows, Row, Rows, SelectRow } from '../components/Card';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { today } from '../components/dates';
import { DateRow, FieldProblems, FieldRow, problemsOf } from '../components/FieldRow';
import { TrashIcon } from '../components/icons';
import { Loaded } from '../components/Loaded';
import { amountToInputText } from '../components/money';
import { SaveBar } from '../components/SaveRow';
import { Screen } from '../components/Screen';
import { useSubmit } from '../components/useSubmit';
import { ownAmount, placeOf, typeGroups, valueWord } from './account-groups';
import { dayError, readAmount } from './amount-text';
import { newConnectionPath } from './ConnectionForm';
import { givesFiles } from './ImportFiles';

const CURRENCIES = ['GBP', 'USD', 'EUR'] as const;
type Currency = (typeof CURRENCIES)[number];

/** An account stays what it is: money, a thing you own, or a debt, whose values are below zero. */
const sameSide = (a: AccountType) => (b: AccountType) =>
  holdsMoney(a) === holdsMoney(b) && isDebt(a) === isDebt(b);

const isInstitution = (id: string): id is InstitutionId => Object.hasOwn(INSTITUTIONS, id);

/** How the value of a new account gets here: read from the provider, from its files, or typed. */
const WAYS = {
  connect: {
    name: 'Read every day',
    sub: 'You connect it next.',
    button: 'Continue',
  },
  files: {
    name: 'From files',
    sub: 'You choose them next.',
    button: 'Continue',
  },
  typed: { name: 'Type it in', sub: undefined, button: 'Add account' },
} as const;
type Way = keyof typeof WAYS;

/** The connector for a provider: its own, else one that reads it among others. */
const connectorFor = ({ connectors }: ConnectionList, institution: InstitutionId) =>
  connectors.find((c) => c.id === institution) ??
  connectors.find((c) => c.reads.includes(institution));

/** The ways that a provider offers, the best one first. */
function waysOf(list: ConnectionList, institution: InstitutionId): Way[] {
  const connector = connectorFor(list, institution);
  const files = givesFiles(institution) ? (['files'] as const) : [];
  const connect = connector === undefined ? [] : (['connect'] as const);
  return [...files, ...connect, 'typed'];
}

export function EditAccount() {
  const { accountId = '' } = useParams<'accountId'>();
  const detail = useQuery(accountQuery(accountId));
  if (detail.data !== undefined) return <AccountForm account={detail.data.account} />;
  return (
    <Screen title="Edit account" backTo={`/accounts/${accountId}`}>
      <Loaded query={detail}>{() => null}</Loaded>
    </Screen>
  );
}

export function NewAccount() {
  const list = useQuery(connectionsQuery);
  if (list.data !== undefined) return <AccountForm connections={list.data} />;
  return (
    <Screen title="New account" backTo="/accounts">
      <Loaded query={list}>{() => null}</Loaded>
    </Screen>
  );
}

type AccountFormProps =
  | { account: Account; connections?: undefined }
  | { account?: undefined; connections: ConnectionList };

/**
 * Changes the details of an account, or adds one. A new one goes on to the screen that imports it,
 * or takes the value it starts with when that is typed in.
 */
function AccountForm({ account, connections }: AccountFormProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const stored = account?.institution ?? 'trading212';
  const [institution, setInstitution] = useState<InstitutionId>(
    isInstitution(stored) ? stored : 'other',
  );
  const [type, setType] = useState<AccountType>(
    account?.type ?? INSTITUTIONS[institution].usualType,
  );
  const [typePicked, setTypePicked] = useState(account !== undefined);
  const [name, setName] = useState(account?.name ?? '');
  const [flexible, setFlexible] = useState(account?.flexible ?? false);
  const [currency, setCurrency] = useState<Currency>('GBP');
  const [amountText, setAmountText] = useState('');
  const [date, setDate] = useState(today);

  const [pickedWay, setPickedWay] = useState<Way | null>(null);

  const connector = connections === undefined ? undefined : connectorFor(connections, institution);
  const ways: Way[] =
    connections === undefined || !holdsMoney(type) ? ['typed'] : waysOf(connections, institution);
  const way = pickedWay !== null && ways.includes(pickedWay) ? pickedWay : (ways[0] ?? 'typed');
  /** A value is typed here. */
  const typesValue = account === undefined && way === 'typed';
  /** The provider's own form asks for the name and the rest. */
  const connects = account === undefined && way === 'connect' && connector !== undefined;

  const amount = readAmount(amountText, currency);
  const errors = {
    name: !connects && name.trim() === '' ? 'Enter a name' : null,
    amount: typesValue ? amount.error : null,
    date: typesValue ? dayError(date, today()) : null,
  };
  const back = account === undefined ? '/accounts' : `/accounts/${account.id}`;

  const form = useSubmit(problemText, () => {
    if (errors.amount !== null) return 'amount';
    if (errors.name !== null) return 'name';
    if (errors.date !== null) return 'date';
    if (connects) {
      // One key of this provider reads all its accounts, so a second connection would add them twice.
      const known = connector.manyAccounts
        ? connections.connections.find((c) => c.connector === connector.id)
        : undefined;
      const to =
        known === undefined
          ? newConnectionPath({ provider: connector.id, type })
          : `/more/connections/${known.id}`;
      return () => navigate(to, { state: originState(location) });
    }
    return async () => {
      const fields = {
        name: name.trim(),
        institution: holdsMoney(type) ? institution : ('other' as const),
        type,
        flexible: flexible && canBeFlexible(type),
      };
      if (account !== undefined) {
        await api.changeAccount(account.id, fields);
        await accountsChanged();
        navigateUp(navigate, back);
        return;
      }
      if (way === 'files') {
        const id = await api.addAccount({ ...fields, currency: 'GBP' });
        await accountsChanged();
        await navigate(`/accounts/${id}/import`, { replace: true });
        return;
      }
      if (amount.amount === null) return;
      const id = await api.addAccount({
        ...fields,
        currency,
        value: { date, amount: ownAmount(type, amount.amount) },
      });
      await accountsChanged();
      // The new account takes the form's place, so Back goes to the list.
      await navigate(`/accounts/${id}`, { replace: true, state: { notice: 'Account added.' } });
    };
  });
  const types =
    account === undefined ? ACCOUNT_TYPES : ACCOUNT_TYPES.filter(sameSide(account.type));
  const shown = <T,>(error: T) => (form.attempted ? error : null);

  return (
    <Screen title={account === undefined ? 'New account' : 'Edit account'} backTo={back}>
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        {typesValue ? (
          <AmountInput
            id="amount"
            label={valueWord(type)}
            currency={currency}
            value={amountText}
            error={shown(errors.amount)}
            onChange={setAmountText}
            onBlur={() => {
              if (amount.amount !== null) setAmountText(amountToInputText(amount.amount, currency));
            }}
          />
        ) : null}
        <Card id="details" title="Details">
          <Rows>
            {holdsMoney(type) ? (
              <SelectRow
                id="institution"
                label="Provider"
                value={institution}
                options={INSTITUTION_IDS}
                name={institutionName}
                onChange={(next) => {
                  setInstitution(next);
                  setPickedWay(null);
                  if (!typePicked) setType(INSTITUTIONS[next].usualType);
                }}
              />
            ) : null}
            {ways.length > 1 ? (
              <SelectRow
                id="way"
                label="Value"
                sub={WAYS[way].sub}
                value={way}
                options={ways}
                name={(option) => WAYS[option].name}
                onChange={setPickedWay}
              />
            ) : null}
            {connects && connector.manyAccounts ? null : (
              <SelectRow
                id="type"
                label="Type"
                value={type}
                options={types}
                groups={typeGroups(types)}
                name={accountTypeLabel}
                onChange={(next) => {
                  setType(next);
                  setTypePicked(true);
                }}
              />
            )}
            {!connects && canBeFlexible(type) ? (
              <SelectRow
                id="flexible"
                label="Flexible ISA"
                sub="Money you take out can go back in the same tax year. Your provider can tell you."
                value={flexible ? 'yes' : 'no'}
                options={['no', 'yes']}
                name={(option) => (option === 'yes' ? 'Yes' : 'No')}
                onChange={(option) => setFlexible(option === 'yes')}
              />
            ) : null}
            {connects ? null : (
              <FieldRow
                id="name"
                name="name"
                label="Name"
                placeholder={`For example: ${holdsMoney(type) ? 'Stocks ISA' : accountTypeLabel(type)}`}
                autoComplete="off"
                maxLength={MAX_ACCOUNT_NAME}
                value={name}
                error={shown(errors.name)}
                onChange={(event) => setName(event.target.value)}
              />
            )}
            {typesValue ? (
              <>
                <SelectRow
                  id="currency"
                  label="Currency"
                  value={currency}
                  options={CURRENCIES}
                  name={(code) => code}
                  onChange={setCurrency}
                />
                <DateRow
                  id="date"
                  label="Value on"
                  value={date}
                  error={shown(errors.date)}
                  onChange={setDate}
                />
              </>
            ) : null}
          </Rows>
        </Card>
        <FieldProblems
          problems={problemsOf([
            { id: 'date', label: 'Value on', value: date, error: shown(errors.date) },
          ])}
        />
        <SaveBar form={form}>{account === undefined ? WAYS[way].button : 'Save'}</SaveBar>
      </form>
      {account === undefined ? null : <DeleteAccount account={account} />}
    </Screen>
  );
}

/** Takes an account away for good, once the person is sure. */
function DeleteAccount({ account }: { account: Account }) {
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <PlainRows>
        <Row Icon={TrashIcon} here danger label="Delete account" onClick={() => setAsking(true)} />
      </PlainRows>
      {asking ? (
        <ConfirmSheet
          portal
          title="Delete this account?"
          closeLabel="Keep the account"
          name={account.name}
          meta={placeOf(account)}
          yes="Delete account"
          failed="The account was not deleted. Try again."
          onClose={() => setAsking(false)}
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
            {holdsMoney(account.type)
              ? 'Its values, holdings, payments and history go too. This cannot be undone.'
              : 'Its values go too. If you sold it or paid it off, add a value of 0 instead to keep its history.'}
          </p>
        </ConfirmSheet>
      ) : null}
    </>
  );
}
