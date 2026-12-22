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
import { api } from '../api/client';
import { goalsChanged, goalsQuery } from '../api/queries';
import { Card, Row, RowGroup, Rows } from '../components/Card';
import { dayText, today } from '../components/dates';
import { FieldSheet, type SheetField, type SheetProps } from '../components/FieldSheet';
import { Meter } from '../components/Meter';
import { amountToInputText, formatAmount } from '../components/money';
import { Notice } from '../components/Notice';
import { readAmount, readRateUpTo } from './amount-text';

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

const goalMeter = ({ target, value }: Goal, type: Account['type'] | undefined) => ({
  limit: target,
  used: value,
  color: type === undefined ? 'var(--color-primary)' : `var(--color-group-${accountGroupOf(type)})`,
});

/** Every goal on Overview. Each opens its account, where the rest is. */
export function Goals({ accounts }: { accounts: readonly Account[] }) {
  const goals = useQuery(goalsQuery).data?.goals ?? [];
  if (goals.length === 0) return null;
  const types = new Map(accounts.map((a) => [a.id, a.type]));
  return (
    <RowGroup id="goals" heading="Goals">
      {goals.map((goal) => (
        <Row
          key={goal.accountId}
          to={`/accounts/${goal.accountId}`}
          label={goal.name}
          sub={stateText(goal)}
          value={partText(goal)}
          meter={goalMeter(goal, types.get(goal.accountId))}
        />
      ))}
    </RowGroup>
  );
}

export function GoalCard({ goal, type }: { goal: Goal; type: Account['type'] }) {
  const { currency, state, value, target, expected, pace, needed, own } = goal;
  const amountText = (amount: number) => formatAmount(amount, currency);
  return (
    <Card id="goal" title="Goal" count={goal.name}>
      <Meter {...goalMeter(goal, type)} />
      <Rows>
        <Row
          label={state === 'reached' ? 'Reached' : 'So far'}
          sub={`${partText(goal)} of ${amountText(target)}`}
          value={formatAmount(value, currency)}
        />
        {needed === null ? null : (
          <>
            {expected === null || pace === null ? (
              <Row
                label="Paid in a month"
                sub={`Known after ${MIN_PACE_MONTHS} months of values`}
                value={'Not yet'}
              />
            ) : (
              <>
                <Row
                  label={state === 'on_track' ? 'On track' : 'Behind'}
                  sub={`What you would have on ${dayText(goal.date)}`}
                  value={formatAmount(expected, currency)}
                />
                <Row
                  label="Paid in a month"
                  sub={own === null ? 'On average lately' : 'On average lately, with the 25% bonus'}
                  value={formatAmount(pace, currency)}
                />
              </>
            )}
            <Row
              label="Needed a month"
              sub={
                own === null
                  ? `Until ${dayText(goal.date)}`
                  : `${amountText(own)} from you, the rest is the bonus`
              }
              value={formatAmount(needed, currency)}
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

interface GoalSheetProps extends SheetProps {
  account: Account;
  /** Undefined: a new one. */
  goal: Goal | undefined;
}

export function GoalSheet({ account, goal, ...sheet }: GoalSheetProps) {
  const { id, currency } = account;
  const [name, setName] = useState(goal?.name ?? '');
  const [targetText, setTarget] = useState(
    goal === undefined ? '' : amountToInputText(goal.target, currency),
  );
  const [date, setDate] = useState(goal?.date ?? '');
  const [growthText, setGrowth] = useState(goal?.growth ?? '');
  const target = readAmount(targetText, currency);
  const growth = readRateUpTo(growthText.trim() === '' ? '0' : growthText, MAX_GOAL_GROWTH);
  const fields: SheetField[] = [
    {
      id: 'goal-name',
      kind: 'text',
      label: 'For',
      placeholder: 'House deposit',
      maxLength: MAX_ACCOUNT_NAME,
      value: name,
      error: name.trim() === '' ? 'Enter a name' : null,
      onChange: setName,
    },
    {
      id: 'goal-target',
      label: 'Target',
      unit: currency,
      value: targetText,
      error: target.amount !== null && target.amount <= 0 ? 'Enter more than zero' : target.error,
      onChange: setTarget,
    },
    {
      id: 'goal-date',
      kind: 'day',
      label: 'By',
      value: date,
      error: date === '' ? 'Enter a date' : date <= today() ? 'Pick a day after today' : null,
      onChange: setDate,
    },
    {
      id: 'goal-growth',
      label: 'Growth',
      sub: 'A year, or the interest rate',
      unit: '%',
      placeholder: '0',
      value: growthText,
      error: growth.error,
      onChange: setGrowth,
    },
  ];
  return (
    <FieldSheet
      {...sheet}
      title={goal === undefined ? 'New goal' : 'Goal'}
      heading={account.name}
      fields={fields}
      save={() =>
        api.setGoal(id, {
          name: name.trim(),
          target: target.amount ?? 0,
          date,
          growth: growth.rate ?? '0',
        })
      }
      clear={
        goal === undefined
          ? null
          : { words: 'Remove this goal', run: () => api.setGoal(id, null), done: 'Goal removed.' }
      }
      changed={goalsChanged}
      saved="Goal saved."
    >
      Growth is a guess: investments can also fall. Leave it empty to count only on what you pay in.
    </FieldSheet>
  );
}
