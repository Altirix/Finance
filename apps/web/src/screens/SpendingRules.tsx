import { spendingCategoryLabel, type CategoryRuleList } from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { spendingRulesQuery } from '../api/queries';
import { ButtonRow, Card, Rows } from '../components/Card';
import { PlusIcon } from '../components/icons';
import { Loaded } from '../components/Loaded';
import { MainActions } from '../components/MainActions';
import { Screen } from '../components/Screen';
import { useToast } from '../components/Toast';
import { RuleSheet } from './SpendingForms';

type Rule = CategoryRuleList['rules'][number];

/** The texts that give a payment its category. */
export function SpendingRules() {
  const rules = useQuery(spendingRulesQuery);
  const [editing, setEditing] = useState<{ rule: Rule | null } | null>(null);
  const toast = useToast();
  return (
    <Screen title="Rules" backTo="/more/spending" toast={toast}>
      <Loaded query={rules}>
        {(data) => (
          <div className="stack">
            <MainActions grow>
              <button type="button" className="button" onClick={() => setEditing({ rule: null })}>
                <PlusIcon className="icon" />
                Add rule
              </button>
            </MainActions>
            <Card id="rules" title="Rules">
              {data.length === 0 ? (
                <p className="empty-line">
                  No rules yet. Add one here, or pick a category for every payment like one you
                  opened.
                </p>
              ) : (
                <Rows>
                  {data.map((rule) => (
                    <ButtonRow
                      key={rule.id}
                      label={rule.text}
                      value={spendingCategoryLabel(rule.category)}
                      onClick={() => setEditing({ rule })}
                    />
                  ))}
                </Rows>
              )}
            </Card>
            <p className="text-meta">
              A rule sorts old and new payments. When two fit, the longer text wins. A category that
              you picked for one payment stays.
            </p>
          </div>
        )}
      </Loaded>
      {editing === null ? null : (
        <RuleSheet
          rule={editing.rule}
          onClose={() => setEditing(null)}
          onDone={(message) => {
            setEditing(null);
            toast.show(message);
          }}
        />
      )}
    </Screen>
  );
}
