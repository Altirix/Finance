import {
  HOME_CURRENCY,
  MAX_MATCH_TEXT,
  SPENDING_CATEGORIES,
  spendingCategoryLabel,
  type CategoryRuleList,
  type SortedBy,
  type SpendingAnswer,
  type SpendingCategory,
} from '@finance/core';
import { useState } from 'react';
import { api } from '../api/client';
import { spendingChanged } from '../api/queries';
import { Card, Row, Rows } from '../components/Card';
import { dayText } from '../components/dates';
import { choice, FieldSheet, type SheetField, type SheetProps } from '../components/FieldSheet';
import { formatAmount } from '../components/money';

const matchError = (text: string) =>
  text.trim().length < 2 ? 'Enter at least two letters of the name' : null;

const SORTED_BY_TEXT: Record<SortedBy, string> = {
  you: 'You picked its category.',
  rule: 'One of your rules gave its category.',
  pair: 'The same amount moved in another of your accounts, so it counts as a transfer.',
  bank: 'The bank gave its category.',
};

/** The text that a rule looks for. */
const ruleText = (value: string, onChange: (text: string) => void): SheetField => ({
  id: 'rule-text',
  kind: 'text',
  label: 'With this text',
  sub: "In the payment's name or details",
  maxLength: MAX_MATCH_TEXT,
  value,
  error: matchError(value),
  onChange,
});

/** Picks the category of a payment, or of every payment with the same name. */
export function CategorySheet({
  payment,
  ...sheet
}: SheetProps & { payment: SpendingAnswer['payments'][number] }) {
  const { id, payee, accountName, date, amount, detail, sortedBy } = payment;
  const [category, setCategory] = useState<SpendingCategory | 'none'>(payment.category ?? 'none');
  const [every, setEvery] = useState(false);
  const [text, setText] = useState(payee.slice(0, MAX_MATCH_TEXT));
  const save = async () => {
    if (category === 'none') return;
    if (!every) {
      await api.chooseCategory(id, category);
      return;
    }
    await api.setSpendingRule({ text, category });
    // What was picked for this one alone would win over the rule.
    if (sortedBy === 'you') await api.chooseCategory(id, null);
  };
  return (
    <FieldSheet
      {...sheet}
      title={payee}
      above={
        <Card id="payment-facts" title="Payment">
          <Rows>
            <Row
              label={accountName}
              sub={dayText(date)}
              value={formatAmount(amount, HOME_CURRENCY)}
            />
            {detail === null ? null : <Row label="Details" sub={detail} />}
          </Rows>
        </Card>
      }
      cards={[
        {
          title: 'Category',
          fields: [
            choice<SpendingCategory | 'none'>({
              id: 'payment-category',
              label: 'Category',
              value: category,
              options:
                payment.category === null ? ['none', ...SPENDING_CATEGORIES] : SPENDING_CATEGORIES,
              name: (c) => spendingCategoryLabel(c === 'none' ? null : c),
              error: category === 'none' ? 'Pick a category' : null,
              onChange: setCategory,
            }),
            choice({
              id: 'payment-every',
              label: 'Use it for',
              value: every ? 'every' : 'one',
              options: ['one', 'every'],
              name: (which) => (which === 'one' ? 'This payment' : 'Every payment like it'),
              onChange: (which) => setEvery(which === 'every'),
            }),
            ...(every ? [ruleText(text, setText)] : []),
          ],
        },
      ]}
      save={save}
      clear={
        sortedBy === 'you'
          ? {
              words: 'Remove your category',
              run: () => api.chooseCategory(id, null),
              done: 'Your category was removed.',
            }
          : null
      }
      changed={spendingChanged}
      saved={every ? 'Rule saved.' : 'Category saved.'}
    >
      {sortedBy === null ? undefined : SORTED_BY_TEXT[sortedBy]}
    </FieldSheet>
  );
}

/** Adds a rule, or changes or removes one. */
export function RuleSheet({
  rule,
  ...sheet
}: SheetProps & { rule: CategoryRuleList['rules'][number] | null }) {
  const [text, setText] = useState(rule?.text ?? '');
  const [category, setCategory] = useState<SpendingCategory>(rule?.category ?? 'groceries');
  const save = async () => {
    await api.setSpendingRule({ text, category });
    // The rule of the same text is replaced on the server; one with a new text is another rule.
    if (rule !== null && rule.text.toLowerCase() !== text.trim().toLowerCase()) {
      await api.deleteSpendingRule(rule.id);
    }
  };
  return (
    <FieldSheet
      {...sheet}
      title={rule === null ? 'Add rule' : 'Edit rule'}
      cards={[
        {
          title: 'Every payment',
          fields: [
            ruleText(text, setText),
            choice({
              id: 'rule-category',
              label: 'Category',
              value: category,
              options: SPENDING_CATEGORIES,
              name: spendingCategoryLabel,
              onChange: setCategory,
            }),
          ],
        },
      ]}
      save={save}
      clear={
        rule === null
          ? null
          : {
              words: 'Remove this rule',
              run: () => api.deleteSpendingRule(rule.id),
              done: 'Rule removed.',
            }
      }
      changed={spendingChanged}
      saved="Rule saved."
    />
  );
}
