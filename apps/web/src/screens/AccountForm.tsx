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
  type InstitutionId,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { accountQuery, accountsChanged, queryClient } from '../api/queries';
import { useNavigate, useParams } from '../app/router';
import { navigateUp } from '../app/up';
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

const CURRENCIES = ['GBP', 'USD', 'EUR'] as const;
type Currency = (typeof CURRENCIES)[number];

/** An account stays what it is: money, a thing you own, or a debt, whose values are below zero. */
const sameSide = (a: AccountType) => (b: AccountType) =>
  holdsMoney(a) === holdsMoney(b) && isDebt(a) === isDebt(b);

const isInstitution = (id: string): id is InstitutionId => Object.hasOwn(INSTITUTIONS, id);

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

/** Adds an account by hand with the value it starts with, or changes the details of one. */
export function AccountForm({ account }: { account?: Account }) {
  const navigate = useNavigate();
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

  const amount = readAmount(amountText, currency);
  const errors = {
    name: name.trim() === '' ? 'Enter a name' : null,
    amount: account === undefined ? amount.error : null,
    date: account === undefined ? dayError(date, today()) : null,
  };
  const back = account === undefined ? '/accounts' : `/accounts/${account.id}`;

  const form = useSubmit(problemText, () => {
    if (errors.amount !== null) return 'amount';
    if (errors.name !== null) return 'name';
    if (errors.date !== null) return 'date';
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
        {account === undefined ? (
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
                  if (!typePicked) setType(INSTITUTIONS[next].usualType);
                }}
              />
            ) : null}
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
            {canBeFlexible(type) ? (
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
            {account === undefined ? (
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
        <SaveBar form={form}>{account === undefined ? 'Add account' : 'Save'}</SaveBar>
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
