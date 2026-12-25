import { ACCOUNT_GROUPS, accountGroupOf, isDebt, type Account } from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { accountsChanged, accountsQuery, connectionsQuery } from '../api/queries';
import { useNavigate } from '../app/router';
import { Card, Rows } from '../components/Card';
import { dayText, today } from '../components/dates';
import { AmountRow, DateRow, FieldProblems, problemsOf } from '../components/FieldRow';
import { Loaded } from '../components/Loaded';
import { formatAmount } from '../components/money';
import { Notice } from '../components/Notice';
import { SaveBar } from '../components/SaveRow';
import { Screen } from '../components/Screen';
import { useSubmit } from '../components/useSubmit';
import { ownAmount, placeOf, valueWord } from './account-groups';
import { dayError, readAmount } from './amount-text';
import { NoAccounts } from './NoAccounts';
import { keptByHand } from './payment-text';

/** Pensions first: most of them have no connection at all. */
const order = (account: Account) => {
  const group = accountGroupOf(account.type);
  return group === 'pensions' ? -1 : ACCOUNT_GROUPS.indexOf(group);
};

/** Types in what several accounts are worth, in one go. */
export function ValuesForm() {
  const accounts = useQuery(accountsQuery);
  return (
    <Screen title="Update values" backTo="/overview">
      <Loaded query={accounts}>
        {(data) =>
          data.length === 0 ? (
            <NoAccounts />
          ) : (
            <Form accounts={data.filter(keptByHand).sort((a, b) => order(a) - order(b))} />
          )
        }
      </Loaded>
    </Screen>
  );
}

function Form({ accounts }: { accounts: readonly Account[] }) {
  const navigate = useNavigate();
  const reading = useQuery(connectionsQuery).data?.connections.some((c) => c.reading) === true;
  const [texts, setTexts] = useState<Readonly<Record<string, string>>>({});
  const [date, setDate] = useState(today);
  const badDay = dayError(date, today());
  const typed = accounts.flatMap((account) => {
    const text = texts[account.id] ?? '';
    return text.trim() === '' ? [] : [{ account, ...readAmount(text, account.currency) }];
  });
  const errorOf = (id: string) => typed.find((t) => t.account.id === id)?.error ?? null;

  const form = useSubmit(problemText, () => {
    const first = typed.find((t) => t.error !== null)?.account ?? accounts[0];
    if (typed.length === 0 || typed.some((t) => t.error !== null)) {
      return first === undefined ? null : `value-${first.id}`;
    }
    if (badDay !== null) return 'values-date';
    return async () => {
      await api.setValues({
        date,
        values: typed.flatMap((t) =>
          t.amount === null
            ? []
            : [{ accountId: t.account.id, amount: ownAmount(t.account.type, t.amount) }],
        ),
      });
      await accountsChanged();
      await navigate('/overview', { replace: true, state: { notice: 'Values saved.' } });
    };
  });
  const shown = (error: string | null) => (form.attempted ? error : null);

  if (accounts.length === 0) {
    return <Notice>Every account is read from its provider, so there is nothing to type.</Notice>;
  }
  return (
    <form noValidate className="stack" onSubmit={form.onSubmit}>
      <Notice role="status">
        {reading && 'Your connected accounts are being read now. Type in the others here.'}
      </Notice>
      <Card id="values-day" title="Day">
        <Rows>
          <DateRow
            id="values-date"
            label="Values on"
            value={date}
            error={shown(badDay)}
            onChange={setDate}
          />
        </Rows>
      </Card>
      <Card id="new-values" title="Values">
        <Rows>
          {accounts.map((account) => (
            <AmountRow
              key={account.id}
              id={`value-${account.id}`}
              label={account.name}
              sub={
                (isDebt(account.type) ? valueWord(account.type) : placeOf(account)) +
                (account.latest === null ? '' : ` · ${dayText(account.latest.date)}`)
              }
              placeholder={
                account.latest === null
                  ? undefined
                  : formatAmount(ownAmount(account.type, account.latest.amount), account.currency)
              }
              value={texts[account.id] ?? ''}
              error={shown(errorOf(account.id))}
              onChange={(text) => setTexts({ ...texts, [account.id]: text })}
            />
          ))}
        </Rows>
      </Card>
      <FieldProblems
        problems={problemsOf([
          { id: 'values-date', value: date, error: shown(badDay) },
          ...accounts.map((a) => ({
            id: `value-${a.id}`,
            label: a.name,
            value: texts[a.id] ?? '',
            error: shown(errorOf(a.id)),
          })),
        ])}
      />
      <SaveBar
        form={{
          busy: form.busy,
          problem:
            form.problem ??
            (form.attempted && typed.length === 0 ? 'Enter at least one value.' : null),
        }}
      >
        Save values
      </SaveBar>
    </form>
  );
}
