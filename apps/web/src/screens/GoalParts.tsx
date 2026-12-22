import {
  accountGroupOf,
  MAX_ACCOUNT_NAME,
  MAX_GOAL_GROWTH,
  MIN_PACE_MONTHS,
  type Account,
  type GoalList,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { goalsChanged, goalsQuery } from '../api/queries';
import { Card, NavRow, Row, RowGroup, Rows } from '../components/Card';
import { dayText, today } from '../components/dates';
import { AmountRow, DateRow, FieldProblems, FieldRow, problemsOf } from '../components/FieldRow';
import { TargetIcon } from '../components/icons';
import { Meter } from '../components/Meter';
import { amountToInputText, formatAmount } from '../components/money';
import { Figure, MoneyRow } from '../components/MoneyRow';
import { Notice } from '../components/Notice';
import { RemoveButton, SaveRow } from '../components/SaveRow';
import { Sheet } from '../components/Sheet';
import { useSubmit } from '../components/useSubmit';
import { readAmount, readPercent } from './amount-text';

type Goal = GoalList['goals'][number];

/** The goal of an account; undefined while there is none, or it is not read yet. */
export const useGoal = (accountId: string): Goal | undefined =>
  useQuery(goalsQuery).data?.goals.find((g) => g.accountId === accountId);

/** Rounded down, so only a goal that is reached says 100%. */
const partText = ({ value, target }: Goal) =>
  `${Math.min(100, Math.max(0, Math.floor((value / target) * 100)))}%`;

function stateText({ state, date, needed, currency }: Goal): string {
  const day = dayText(date);
  const pay = `${formatAmount(needed ?? 0, currency)} a month needed for ${day}`;
  switch (state) {
    case 'reached':
      return 'Reached';
    case 'missed':
      return `Not reached by ${day}`;
    case 'on_track':
      return `On track for ${day}`;
    case 'behind':
      return `Behind, ${pay}`;
    case 'new':
      return pay;
  }
}

/** Every goal on Overview. Each opens its account, where the rest is. */
export function Goals() {
  const goals = useQuery(goalsQuery).data?.goals ?? [];
  if (goals.length === 0) return null;
  return (
    <RowGroup id="goals" heading="Goals">
      {goals.map((goal) => (
        <li key={goal.accountId}>
          <NavRow
            to={`/accounts/${goal.accountId}`}
            Icon={TargetIcon}
            label={goal.name}
            sub={stateText(goal)}
            value={<span className="text-amount">{partText(goal)}</span>}
          />
        </li>
      ))}
    </RowGroup>
  );
}

export function GoalCard({ goal, type }: { goal: Goal; type: Account['type'] }) {
  const { currency, state, value, target, expected, pace, needed, own } = goal;
  const amountText = (amount: number) => formatAmount(amount, currency);
  return (
    <Card id="goal" title="Goal" count={goal.name}>
      <Meter limit={target} used={value} color={`var(--color-group-${accountGroupOf(type)})`} />
      <Rows>
        <MoneyRow
          label={state === 'reached' ? 'Reached' : 'So far'}
          sub={`${partText(goal)} of ${amountText(target)}`}
          amount={value}
          currency={currency}
        />
        {needed === null ? null : (
          <>
            {expected === null || pace === null ? (
              <Row label="Paid in a month" sub={`Known after ${MIN_PACE_MONTHS} months of values`}>
                <Figure>Not yet</Figure>
              </Row>
            ) : (
              <>
                <MoneyRow
                  label={state === 'on_track' ? 'On track' : 'Behind'}
                  sub={`What you would have on ${dayText(goal.date)}`}
                  amount={expected}
                  currency={currency}
                />
                <MoneyRow
                  label="Paid in a month"
                  sub={own === null ? 'On average lately' : 'On average lately, with the 25% bonus'}
                  amount={pace}
                  currency={currency}
                />
              </>
            )}
            <MoneyRow
              label="Needed a month"
              sub={
                own === null
                  ? `Until ${dayText(goal.date)}`
                  : `${amountText(own)} from you, the rest is the bonus`
              }
              amount={needed}
              currency={currency}
            />
          </>
        )}
      </Rows>
      <Notice tone="warning">
        {goal.aboveLimit &&
          'That is more than a Lifetime ISA can take in a year. Pick a later day or a lower target.'}
      </Notice>
      <Notice>{state === 'missed' && `${dayText(goal.date)} has passed. Pick a new day.`}</Notice>
    </Card>
  );
}

interface GoalSheetProps {
  account: Account;
  /** Undefined: a new one. */
  goal: Goal | undefined;
  onClose: () => void;
  onDone: (message: string) => void;
}

export function GoalSheet({ account, goal, onClose, onDone }: GoalSheetProps) {
  const { id, currency } = account;
  const [name, setName] = useState(goal?.name ?? '');
  const [targetText, setTarget] = useState(
    goal === undefined ? '' : amountToInputText(goal.target, currency),
  );
  const [date, setDate] = useState(goal?.date ?? '');
  const [growthText, setGrowth] = useState(goal?.growth ?? '');
  const target = readAmount(targetText, currency);
  const growth = readPercent(growthText.trim() === '' ? '0' : growthText, MAX_GOAL_GROWTH);
  const errors = {
    name: name.trim() === '' ? 'Enter a name' : null,
    target: target.amount !== null && target.amount <= 0 ? 'Enter more than zero' : target.error,
    date: date === '' ? 'Enter a date' : date <= today() ? 'Pick a day after today' : null,
    growth: growth.error,
  };
  const finish = async (change: Promise<unknown>, message: string) => {
    await change;
    await goalsChanged();
    onDone(message);
  };
  const form = useSubmit(problemText, () => {
    if (errors.name !== null) return 'goal-name';
    if (target.amount === null || errors.target !== null) return 'goal-target';
    if (errors.date !== null) return 'goal-date';
    if (growth.rate === null) return 'goal-growth';
    const input = { name: name.trim(), target: target.amount, date, growth: growth.rate };
    return () => finish(api.setGoal(id, input), 'Goal saved.');
  });
  const shown = (error: string | null) => (form.attempted ? error : null);
  return (
    <Sheet title={goal === undefined ? 'New goal' : 'Goal'} busy={form.busy} onClose={onClose}>
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        <Card id="goal-fields" title={account.name}>
          <Rows>
            <FieldRow
              id="goal-name"
              name="goal-name"
              label="For"
              placeholder="House deposit"
              maxLength={MAX_ACCOUNT_NAME}
              autoComplete="off"
              value={name}
              error={shown(errors.name)}
              onChange={(event) => setName(event.target.value)}
            />
            <AmountRow
              id="goal-target"
              label="Target"
              unit={currency}
              value={targetText}
              error={shown(errors.target)}
              onChange={setTarget}
            />
            <DateRow
              id="goal-date"
              label="By"
              ahead
              value={date}
              error={shown(errors.date)}
              onChange={setDate}
            />
            <AmountRow
              id="goal-growth"
              label="Growth"
              sub="A year, or the interest rate"
              unit="%"
              placeholder="0"
              value={growthText}
              error={shown(errors.growth)}
              onChange={setGrowth}
            />
          </Rows>
        </Card>
        <FieldProblems
          problems={problemsOf([
            { id: 'goal-target', label: 'Target', value: targetText, error: shown(errors.target) },
            { id: 'goal-date', label: 'By', value: date, error: shown(errors.date) },
            { id: 'goal-growth', label: 'Growth', value: growthText, error: shown(errors.growth) },
          ])}
        />
        <p className="text-meta">
          Growth is a guess: investments can also fall. Leave it empty to count only on what you pay
          in.
        </p>
        <SaveRow form={form} />
        {goal === undefined ? null : (
          <RemoveButton form={form} run={() => finish(api.setGoal(id, null), 'Goal removed.')}>
            Remove this goal
          </RemoveButton>
        )}
      </form>
    </Sheet>
  );
}
