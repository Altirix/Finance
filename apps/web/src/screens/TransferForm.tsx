import {
  accountGroupOf,
  canTransfer,
  institutionName,
  MAX_TRANSFER_NOTE,
  type Account,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { accountsChanged, accountsQuery } from '../api/queries';
import { useNavigate, useParams } from '../app/router';
import { AmountInput } from '../components/AmountInput';
import { Card, Rows, SelectRow } from '../components/Card';
import { today } from '../components/dates';
import { DateRow, FieldProblems, FieldRow, problemsOf } from '../components/FieldRow';
import { Loaded } from '../components/Loaded';
import { SaveBar } from '../components/SaveRow';
import { Screen } from '../components/Screen';
import { useSubmit } from '../components/useSubmit';
import { dayError, readAmount } from './amount-text';
import { NotFound } from './NotFound';

const ELSEWHERE = 'elsewhere';

/** Records a move of money between providers, which is neither growth nor a new payment. */
export function TransferForm() {
  const { accountId = '' } = useParams<'accountId'>();
  const accounts = useQuery(accountsQuery);
  const account = accounts.data?.find((a) => a.id === accountId);
  if (accounts.data !== undefined && account === undefined) return <NotFound />;
  return (
    <Screen title="Transfer" backTo={`/accounts/${accountId}`}>
      <Loaded query={accounts}>
        {(all) => (account === undefined ? null : <Form account={account} accounts={all} />)}
      </Loaded>
    </Screen>
  );
}

function Form({ account, accounts }: { account: Account; accounts: readonly Account[] }) {
  const navigate = useNavigate();
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const others = accounts.filter(
    (a) =>
      a.id !== account.id && a.currency === account.currency && canTransfer(a.type, account.type),
  );
  const [otherId, setOtherId] = useState(ELSEWHERE);
  const [who, setWho] = useState('');
  const [text, setText] = useState('');
  const [left, setLeft] = useState(today);
  const [arrivedPick, setArrived] = useState<string | null>(null);
  const [emptied, setEmptied] = useState(false);

  const other = others.find((a) => a.id === otherId) ?? null;
  const from = direction === 'in' ? other : account;
  const to = direction === 'in' ? account : other;
  // With one side here there is one date. With both, it arrives the day it left until told so.
  const arrived = from === null || arrivedPick !== null ? (arrivedPick ?? today()) : left;

  const amount = readAmount(text, account.currency);
  const errors = {
    amount: amount.error ?? (amount.amount > 0 ? null : 'Enter an amount above zero'),
    left: from === null ? null : dayError(left, today()),
    arrived:
      to === null
        ? null
        : (dayError(arrived, today()) ??
          (from !== null && arrived < left ? 'This is before it left' : null)),
  };

  const form = useSubmit(problemText, () => {
    if (amount.amount === null || errors.amount !== null) return 'transfer-amount';
    if (errors.left !== null) return 'left';
    if (errors.arrived !== null) return 'arrived';
    const minor = amount.amount;
    return async () => {
      await api.addTransfer({
        from: from === null ? null : { accountId: from.id, date: left },
        to: to === null ? null : { accountId: to.id, date: arrived },
        amount: minor,
        note: other !== null || who.trim() === '' ? null : who.trim(),
        emptied: from !== null && emptied,
      });
      await accountsChanged();
      await navigate(`/accounts/${account.id}`, {
        replace: true,
        state: { notice: 'Transfer saved. Update the value if it changed.' },
      });
    };
  });
  const shown = (error: string | null) => (form.attempted ? error : null);
  const group = accountGroupOf(account.type);

  return (
    <form noValidate className="stack" onSubmit={form.onSubmit}>
      <AmountInput
        id="transfer-amount"
        label="Amount moved"
        currency={account.currency}
        value={text}
        error={shown(errors.amount)}
        onChange={setText}
      />
      <Card id="transfer-details" title="Details">
        <Rows>
          <SelectRow
            id="direction"
            label={account.name}
            value={direction}
            options={['in', 'out']}
            name={(d) => (d === 'in' ? 'Money came in' : 'Money went out')}
            onChange={setDirection}
          />
          <SelectRow
            id="other"
            label={direction === 'in' ? 'From' : 'To'}
            value={other === null ? ELSEWHERE : other.id}
            options={[ELSEWHERE, ...others.map((a) => a.id)]}
            name={(id) => {
              const found = others.find((a) => a.id === id);
              return found === undefined
                ? 'Not in this app'
                : `${found.name} (${institutionName(found.institution)})`;
            }}
            onChange={setOtherId}
          />
          {other === null ? (
            <FieldRow
              id="who"
              name="who"
              label="Provider"
              placeholder="Optional"
              autoComplete="off"
              maxLength={MAX_TRANSFER_NOTE}
              value={who}
              onChange={(event) => setWho(event.target.value)}
            />
          ) : null}
          {from === null ? null : (
            <>
              <DateRow
                id="left"
                label="Left on"
                value={left}
                error={shown(errors.left)}
                onChange={setLeft}
              />
              <SelectRow
                id="emptied"
                label="Moved"
                sub={emptied ? `${from.name} is set to zero from that day` : undefined}
                value={emptied ? 'all' : 'part'}
                options={['part', 'all']}
                name={(option) => (option === 'all' ? 'The whole account' : 'Part of it')}
                onChange={(option) => setEmptied(option === 'all')}
              />
            </>
          )}
          {to === null ? null : (
            <DateRow
              id="arrived"
              label="Arrived on"
              value={arrived}
              error={shown(errors.arrived)}
              onChange={setArrived}
            />
          )}
        </Rows>
      </Card>
      <FieldProblems
        problems={problemsOf([
          { id: 'left', label: 'Left on', value: left, error: shown(errors.left) },
          { id: 'arrived', label: 'Arrived on', value: arrived, error: shown(errors.arrived) },
        ])}
      />
      <p className="text-meta">
        {group === 'isas'
          ? 'A transfer does not use your ISA allowance and does not count as growth. If you took the money out yourself and paid it in again, add a payment instead.'
          : group === 'pensions'
            ? 'A transfer does not use your pension allowance and does not count as growth.'
            : 'A transfer does not count as growth. Money that goes into an ISA or a pension is a payment there.'}
      </p>
      <SaveBar form={form}>Save transfer</SaveBar>
    </form>
  );
}
