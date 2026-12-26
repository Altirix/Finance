import type { HistoryGap } from '@finance/core';
import { api, problemText } from '../api/client';
import { accountsChanged } from '../api/queries';
import { Card, PlainRows, Row, Rows } from '../components/Card';
import { dayText } from '../components/dates';
import { UploadIcon } from '../components/icons';
import { formatQuantity } from '../components/money';
import { Notice } from '../components/Notice';
import { useTask } from '../components/useTask';
import { plural } from '../components/words';

/* What is not on record of an account, and the way to the files that fill it in. */

/** The first day that shows a gap, when one tells: what is missing is from before it. */
const gapDay = ({ units, payments }: HistoryGap) =>
  [...units.map((u) => u.before), payments?.before ?? null]
    .filter((day) => day !== null)
    .sort()
    .at(-1);

/** "Orders and payments from before 1 Mar 2023", or how many costs when that is all. */
function gapText(gap: HistoryGap): string {
  const what = [
    ...(gap.units.length === 0 ? [] : ['orders']),
    ...(gap.payments === null ? [] : ['payments']),
  ];
  if (what.length === 0) return `The cost of ${plural(gap.costs.length, 'holding')} is not known`;
  const day = gapDay(gap);
  const from = day === undefined ? '' : ` from before ${dayText(day)}`;
  return `No ${what.join(' or ')}${from}`;
}

/** On the account: what is missing, leading to where files are added. */
export function MissingRow({ accountId, gap }: { accountId: string; gap: HistoryGap }) {
  return (
    <PlainRows>
      <Row
        to={`/accounts/${accountId}/import`}
        Icon={UploadIcon}
        label="Add missing history"
        sub={gapText(gap)}
      />
    </PlainRows>
  );
}

function unitText({ side, before }: HistoryGap['units'][number]) {
  if (side === 'sell') return 'Bought or moved in, and no longer held. No order says when it went.';
  return before === null
    ? 'Held, with no order that says when it was bought or moved in.'
    : `Bought or moved in before ${dayText(before)}.`;
}

/** Each thing that is missing. With `accountId`, the reminder of it can be put aside. */
export function MissingCard(props: { title: string; gap: HistoryGap; accountId?: string }) {
  const { title, gap, accountId } = props;
  const task = useTask(problemText);
  return (
    <>
      <Card id="missing" title={title}>
        <Rows>
          {gap.units.map((unit) => (
            <Row
              key={`${unit.name} ${unit.side}`}
              label={unit.name}
              sub={unitText(unit)}
              value={formatQuantity(unit.quantity)}
            />
          ))}
          {gap.payments === null ? null : (
            <Row
              label="Payments in"
              sub={
                gap.payments.before === null
                  ? 'Something was bought, and no payment is on record.'
                  : `Something was bought before the first payment on ${dayText(gap.payments.before)}.`
              }
            />
          )}
          {gap.costs.map((name) => (
            <Row key={name} label={`Cost of ${name}`} sub="The orders do not tell what was paid." />
          ))}
          {accountId === undefined || gap.dismissed ? null : (
            <Row
              here
              label="Stop reminding me"
              sub="For when you have no files for this"
              disabled={task.busy}
              onClick={() =>
                task.run(async () => {
                  await api.dismissGap(accountId);
                  await accountsChanged();
                })
              }
            />
          )}
        </Rows>
      </Card>
      <Notice tone="error" role="alert">
        {task.problem}
      </Notice>
    </>
  );
}
