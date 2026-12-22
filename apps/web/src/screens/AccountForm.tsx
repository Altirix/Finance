import {
  ACCOUNT_TYPES,
  accountTypeLabel,
  canBeFlexible,
  INSTITUTION_IDS,
  INSTITUTIONS,
  institutionName,
  MAX_ACCOUNT_NAME,
  type Account,
  type AccountType,
  type InstitutionId,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { accountQuery, accountsChanged } from '../api/queries';
import { useNavigate, useParams } from '../app/router';
import { navigateUp } from '../app/up';
import { AmountInput } from '../components/AmountInput';
import { Card, Rows, SelectRow } from '../components/Card';
import { today } from '../components/dates';
import { FieldProblems, FieldRow, problemsOf } from '../components/FieldRow';
import { amountToInputText, cleanAmountText } from '../components/money';
import { useTitleId } from '../components/HeaderSlot';
import { PageHeader } from '../components/PageHeader';
import { useSubmit } from '../components/useSubmit';
import { dayError, readAmount } from './amount-text';
import { LoadProblem, Skeleton } from './parts';
import '../styles/details-card.css';
import '../styles/form-actions.css';

const CURRENCIES = ['GBP', 'USD', 'EUR'] as const;
type Currency = (typeof CURRENCIES)[number];

const isInstitution = (id: string): id is InstitutionId => Object.hasOwn(INSTITUTIONS, id);

export function EditAccount() {
  const titleId = useTitleId();
  const { accountId = '' } = useParams<'accountId'>();
  const detail = useQuery(accountQuery(accountId));
  if (detail.data !== undefined) return <AccountForm account={detail.data.account} />;
  return (
    <section aria-labelledby={titleId}>
      <PageHeader title="Edit account" backTo={`/accounts/${accountId}`} />
      {detail.isError ? (
        <LoadProblem error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <Skeleton />
      )}
    </section>
  );
}

/** Adds an account by hand with the value it starts with, or changes the details of one. */
export function AccountForm({ account }: { account?: Account }) {
  const titleId = useTitleId();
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
        institution,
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
        value: { date, amount: amount.amount },
      });
      await accountsChanged();
      // The new account takes the form's place, so Back goes to the list.
      await navigate(`/accounts/${id}`, { replace: true, state: { notice: 'Account added.' } });
    };
  });
  const shown = <T,>(error: T) => (form.attempted ? error : null);

  return (
    <section aria-labelledby={titleId}>
      <PageHeader title={account === undefined ? 'New account' : 'Edit account'} backTo={back} />
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        {account === undefined ? (
          <AmountInput
            id="amount"
            label="Value"
            currency={currency}
            value={amountText}
            error={shown(errors.amount)}
            onChange={(text) => setAmountText(cleanAmountText(text))}
            onBlur={() => {
              if (amount.amount !== null) setAmountText(amountToInputText(amount.amount, currency));
            }}
          />
        ) : null}
        <Card id="details" title="Details">
          <Rows>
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
            <SelectRow
              id="type"
              label="Type"
              value={type}
              options={ACCOUNT_TYPES}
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
              placeholder="For example: Stocks ISA"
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
                <FieldRow
                  id="date"
                  name="date"
                  type="date"
                  label="Value on"
                  max={today()}
                  value={date}
                  error={shown(errors.date)}
                  onChange={(event) => setDate(event.target.value)}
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
        <div className="form-actions">
          {form.problem === null ? null : (
            <p role="alert" className="form-actions__problem">
              {form.problem}
            </p>
          )}
          <button type="submit" className="button button--block" disabled={form.busy}>
            {form.busy ? 'Saving' : account === undefined ? 'Add account' : 'Save'}
          </button>
        </div>
      </form>
    </section>
  );
}
