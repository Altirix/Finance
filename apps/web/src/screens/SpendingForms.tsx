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
import { api, problemText } from '../api/client';
import { spendingChanged } from '../api/queries';
import { Card, Row, Rows, SelectRow } from '../components/Card';
import { dayText } from '../components/dates';
import { FieldProblems, FieldRow, problemsOf } from '../components/FieldRow';
import { MoneyRow } from '../components/MoneyRow';
import { SaveRow } from '../components/SaveRow';
import { Sheet } from '../components/Sheet';
import { useSubmit } from '../components/useSubmit';

interface SheetProps {
  onClose: () => void;
  onDone: (message: string) => void;
}

const matchError = (text: string) =>
  text.trim().length < 2 ? 'Enter at least two letters of the name' : null;

const SORTED_BY_TEXT: Record<SortedBy, string> = {
  you: 'You picked its category.',
  rule: 'One of your rules gave its category.',
  pair: 'The same amount moved in another of your accounts, so it counts as a transfer.',
  bank: 'The bank gave its category.',
};

/** Picks the category of a payment, or of every payment with the same name. */
export function CategorySheet({
  payment,
  onClose,
  onDone,
}: SheetProps & { payment: SpendingAnswer['payments'][number] }) {
  const [category, setCategory] = useState<SpendingCategory | 'none'>(payment.category ?? 'none');
  const [every, setEvery] = useState(false);
  const [text, setText] = useState(payment.payee.slice(0, MAX_MATCH_TEXT));
  const error = every ? matchError(text) : null;
  const form = useSubmit(problemText, () => {
    if (category === 'none') return 'payment-category';
    if (error !== null) return 'rule-text';
    return async () => {
      if (every) {
        await api.setSpendingRule({ text, category });
        // What was picked for this one alone would win over the rule.
        if (payment.sortedBy === 'you') await api.chooseCategory(payment.id, null);
      } else {
        await api.chooseCategory(payment.id, category);
      }
      await spendingChanged();
      onDone(every ? 'Rule saved.' : 'Category saved.');
    };
  });
  const shown = form.attempted ? error : null;
  return (
    <Sheet title={payment.payee} busy={form.busy} onClose={onClose}>
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        <Card id="payment-facts" title="Payment">
          <Rows>
            <MoneyRow
              label={payment.accountName}
              sub={dayText(payment.date)}
              amount={payment.amount}
              currency={HOME_CURRENCY}
            />
            {payment.detail === null ? null : <Row label="Details" sub={payment.detail} />}
          </Rows>
        </Card>
        <Card id="payment-category-card" title="Category">
          <Rows>
            <SelectRow
              id="payment-category"
              label="Category"
              value={category}
              options={
                payment.category === null
                  ? (['none', ...SPENDING_CATEGORIES] as const)
                  : SPENDING_CATEGORIES
              }
              name={(c) => spendingCategoryLabel(c === 'none' ? null : c)}
              invalid={form.attempted && category === 'none'}
              onChange={setCategory}
            />
            <SelectRow
              id="payment-every"
              label="Use it for"
              value={every ? 'every' : 'one'}
              options={['one', 'every']}
              name={(which) => (which === 'one' ? 'This payment' : 'Every payment like it')}
              onChange={(which) => setEvery(which === 'every')}
            />
            {every ? <RuleTextRow value={text} error={shown} onChange={setText} /> : null}
          </Rows>
        </Card>
        <FieldProblems problems={problemsOf([{ id: 'rule-text', value: text, error: shown }])} />
        {payment.sortedBy === null ? null : (
          <p className="text-meta">{SORTED_BY_TEXT[payment.sortedBy]}</p>
        )}
        <SaveRow form={form} />
        {payment.sortedBy === 'you' ? (
          <button
            type="button"
            className="button button--block button--secondary"
            disabled={form.busy}
            onClick={() =>
              form.run(async () => {
                await api.chooseCategory(payment.id, null);
                await spendingChanged();
                onDone('Your category was removed.');
              })
            }
          >
            Remove your category
          </button>
        ) : null}
      </form>
    </Sheet>
  );
}

function RuleTextRow(props: {
  value: string;
  error: string | null;
  onChange: (text: string) => void;
}) {
  return (
    <FieldRow
      id="rule-text"
      name="rule-text"
      label="With this text"
      sub="In the payment's name or details"
      autoComplete="off"
      maxLength={MAX_MATCH_TEXT}
      value={props.value}
      error={props.error}
      onChange={(event) => props.onChange(event.target.value)}
    />
  );
}

/** Adds a rule, or changes or removes one. */
export function RuleSheet({
  rule,
  onClose,
  onDone,
}: SheetProps & { rule: CategoryRuleList['rules'][number] | null }) {
  const [text, setText] = useState(rule?.text ?? '');
  const [category, setCategory] = useState<SpendingCategory>(rule?.category ?? 'groceries');
  const error = matchError(text);
  const form = useSubmit(problemText, () => {
    if (error !== null) return 'rule-text';
    return async () => {
      await api.setSpendingRule({ text, category });
      // The rule of the same text is replaced on the server; one with a new text is another rule.
      if (rule !== null && rule.text.toLowerCase() !== text.trim().toLowerCase()) {
        await api.deleteSpendingRule(rule.id);
      }
      await spendingChanged();
      onDone('Rule saved.');
    };
  });
  const shown = form.attempted ? error : null;
  return (
    <Sheet title={rule === null ? 'Add rule' : 'Edit rule'} busy={form.busy} onClose={onClose}>
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        <Card id="rule-fields" title="Every payment">
          <Rows>
            <RuleTextRow value={text} error={shown} onChange={setText} />
            <SelectRow
              id="rule-category"
              label="Category"
              value={category}
              options={SPENDING_CATEGORIES}
              name={spendingCategoryLabel}
              onChange={setCategory}
            />
          </Rows>
        </Card>
        <FieldProblems problems={problemsOf([{ id: 'rule-text', value: text, error: shown }])} />
        <SaveRow form={form} />
        {rule === null ? null : (
          <button
            type="button"
            className="button button--block button--secondary"
            disabled={form.busy}
            onClick={() =>
              form.run(async () => {
                await api.deleteSpendingRule(rule.id);
                await spendingChanged();
                onDone('Rule removed.');
              })
            }
          >
            Remove this rule
          </button>
        )}
      </form>
    </Sheet>
  );
}
