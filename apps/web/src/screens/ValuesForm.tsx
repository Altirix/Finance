import { ACCOUNT_GROUPS, accountGroupOf, institutionName, type Account } from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { accountsChanged, accountsQuery, connectionsQuery } from '../api/queries';
import { useNavigate } from '../app/router';
import { Card, Rows } from '../components/Card';
import { dayText, today } from '../components/dates';
import { FieldProblems, FieldRow, problemsOf } from '../components/FieldRow';
import { cleanAmountText, formatAmount } from '../components/money';
import { Notice } from '../components/Notice';
import { useTitleId } from '../components/HeaderSlot';
import { PageHeader } from '../components/PageHeader';
import { useSubmit } from '../components/useSubmit';
import { dayError, readAmount } from './amount-text';
import { LoadProblem, Skeleton } from './parts';
import { keptByHand } from './payment-text';
import '../styles/details-card.css';
import '../styles/form-actions.css';

/** Pensions first: most of them have no connection at all. */
const order = (account: Account) => {
  const group = accountGroupOf(account.type);
  return group === 'pensions' ? -1 : ACCOUNT_GROUPS.indexOf(group);
};

/** Types in what several accounts are worth, in one go. */
export function ValuesForm() {
  const titleId = useTitleId();
  const accounts = useQuery(accountsQuery);
  return (
    <section aria-labelledby={titleId}>
      <PageHeader title="Update values" backTo="/accounts" />
      {accounts.data !== undefined ? (
        <Form accounts={accounts.data.filter(keptByHand).sort((a, b) => order(a) - order(b))} />
      ) : accounts.isError ? (
        <LoadProblem error={accounts.error} onRetry={() => void accounts.refetch()} />
      ) : (
        <Skeleton />
      )}
    </section>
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
          t.amount === null ? [] : [{ accountId: t.account.id, amount: t.amount }],
        ),
      });
      await accountsChanged();
      await navigate('/accounts', { replace: true, state: { notice: 'Values saved.' } });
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
          <FieldRow
            id="values-date"
            name="values-date"
            type="date"
            label="Values on"
            max={today()}
            value={date}
            error={shown(badDay)}
            onChange={(event) => setDate(event.target.value)}
          />
        </Rows>
      </Card>
      <Card id="new-values" title="Values">
        <Rows>
          {accounts.map((account) => (
            <FieldRow
              key={account.id}
              id={`value-${account.id}`}
              name={`value-${account.id}`}
              label={account.name}
              sub={
                institutionName(account.institution) +
                (account.latest === null ? '' : ` · ${dayText(account.latest.date)}`)
              }
              inputMode="decimal"
              autoComplete="off"
              placeholder={
                account.latest === null
                  ? '0.00'
                  : formatAmount(account.latest.amount, account.currency)
              }
              value={texts[account.id] ?? ''}
              error={shown(errorOf(account.id))}
              onChange={(event) =>
                setTexts({ ...texts, [account.id]: cleanAmountText(event.target.value) })
              }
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
      <div className="form-actions">
        {form.problem !== null || (form.attempted && typed.length === 0) ? (
          <p role="alert" className="form-actions__problem">
            {form.problem ?? 'Enter at least one value.'}
          </p>
        ) : null}
        <button type="submit" className="button button--block" disabled={form.busy}>
          {form.busy ? 'Saving' : 'Save values'}
        </button>
      </div>
    </form>
  );
}
